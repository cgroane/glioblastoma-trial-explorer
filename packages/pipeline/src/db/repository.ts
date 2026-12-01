import { ConditionalCheckFailedException, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  type DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { Trial } from "@gte/shared";
import {
  type ChangeItem,
  ChangeItem as ChangeItemSchema,
  type ChangeKind,
  type FieldChange,
  GSI1,
  keys,
  type RunItem,
  RunItem as RunItemSchema,
  type StoredTrial,
  TrialItem,
} from "./items.ts";

/** DynamoDB's hard limit is 400 KB per item; we refuse well before it so a write never fails mid-sync. */
export const MAX_ITEM_BYTES = 350_000;

export class ItemTooLargeError extends Error {
  override name = "ItemTooLargeError";
}
export class DataIntegrityError extends Error {
  override name = "DataIntegrityError";
}

export interface WriteTrialInput {
  trial: Trial;
  contentKey: string;
  normalizerVersion: number;
  /** contentKey we read before diffing; null if the trial is new. Used for optimistic locking. */
  expectedContentKey: string | null;
  firstSeenAt: string;
  at: string;
  runId: string;
  change: { kind: ChangeKind; fields: FieldChange[] };
}

export type WriteOutcome = "written" | "conflict";

/**
 * All DynamoDB access goes through here — the rest of the pipeline never builds keys or expressions.
 *
 * Writes use *optimistic locking*: we only overwrite a trial if its contentKey is still the one we read.
 * If two syncs overlap (a manual run during a scheduled one), the loser gets "conflict" instead of
 * silently clobbering newer data; the next run reconciles. No locks, no lost updates.
 */
export class TrialRepository {
  constructor(
    private readonly doc: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  /** Every trial (in or out of the cohort). Stored data that no longer satisfies the contract → trial: null. */
  async listTrials(): Promise<StoredTrial[]> {
    const items = await this.queryAll({
      TableName: this.table,
      IndexName: GSI1.name,
      KeyConditionExpression: "GSI1PK = :pk",
      ExpressionAttributeValues: { ":pk": GSI1.trialPk },
    });
    return items.map((raw) => {
      const item = TrialItem.safeParse(raw);
      if (!item.success) {
        throw new DataIntegrityError(`Malformed trial item ${String(raw.PK)}: ${item.error.message}`);
      }
      const trial = Trial.safeParse(item.data.data);
      return {
        id: item.data.id,
        inCohort: item.data.inCohort,
        contentKey: item.data.contentKey,
        firstSeenAt: item.data.firstSeenAt,
        trial: trial.success ? trial.data : null,
      };
    });
  }

  /** Change history for one trial, oldest first (SK sorts by ISO timestamp). */
  async getHistory(id: string): Promise<ChangeItem[]> {
    const items = await this.queryAll({
      TableName: this.table,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": keys.trial(id).PK, ":prefix": "CHANGE#" },
    });
    return items.map((i) => ChangeItemSchema.parse(i));
  }

  /** Atomically write the trial's new state and the change record describing it. */
  async writeTrial(input: WriteTrialInput): Promise<WriteOutcome> {
    const { trial, at, runId } = input;
    const metaItem = {
      ...keys.trial(trial.id),
      GSI1PK: GSI1.trialPk,
      GSI1SK: trial.id,
      entity: "trial",
      id: trial.id,
      inCohort: true,
      contentKey: input.contentKey,
      normalizerVersion: input.normalizerVersion,
      firstSeenAt: input.firstSeenAt,
      syncedAt: at,
      leftCohortAt: null,
      data: trial,
    };
    const bytes = Buffer.byteLength(JSON.stringify(metaItem));
    if (bytes > MAX_ITEM_BYTES) {
      throw new ItemTooLargeError(`${trial.id} is ${bytes} bytes (limit ${MAX_ITEM_BYTES})`);
    }

    const changeItem: ChangeItem = {
      ...keys.change(trial.id, at, runId),
      entity: "change",
      id: trial.id,
      runId,
      at,
      kind: input.change.kind,
      fields: input.change.fields,
    };

    return this.transact([
      {
        Put: {
          TableName: this.table,
          Item: metaItem,
          ...(input.expectedContentKey === null
            ? { ConditionExpression: "attribute_not_exists(PK)" }
            : {
                ConditionExpression: "contentKey = :expected",
                ExpressionAttributeValues: { ":expected": input.expectedContentKey },
              }),
        },
      },
      { Put: { TableName: this.table, Item: changeItem, ConditionExpression: "attribute_not_exists(PK)" } },
    ]);
  }

  /**
   * Soft delete: a trial that no longer matches the cohort query is kept (with its history) but hidden from
   * exports. Deleting it would erase the audit trail and make a later re-appearance look brand new.
   */
  async markLeftCohort(input: {
    id: string;
    expectedContentKey: string;
    at: string;
    runId: string;
  }): Promise<WriteOutcome> {
    const changeItem: ChangeItem = {
      ...keys.change(input.id, input.at, input.runId),
      entity: "change",
      id: input.id,
      runId: input.runId,
      at: input.at,
      kind: "left_cohort",
      fields: [{ field: "inCohort", from: true, to: false }],
    };
    return this.transact([
      {
        Update: {
          TableName: this.table,
          Key: keys.trial(input.id),
          UpdateExpression: "SET inCohort = :false, leftCohortAt = :at, syncedAt = :at",
          ConditionExpression: "contentKey = :expected AND inCohort = :true",
          ExpressionAttributeValues: {
            ":false": false,
            ":true": true,
            ":at": input.at,
            ":expected": input.expectedContentKey,
          },
        },
      },
      { Put: { TableName: this.table, Item: changeItem, ConditionExpression: "attribute_not_exists(PK)" } },
    ]);
  }

  /** Claim-check pointer to the raw payload. Content-addressed, so writing it twice is a no-op. */
  async putRawRef(input: { id: string; sha: string; objectKey: string; runId: string; at: string }) {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            ...keys.rawRef(input.id, input.sha),
            entity: "rawref",
            id: input.id,
            objectKey: input.objectKey,
            firstSeenRunId: input.runId,
            firstSeenAt: input.at,
          },
          ConditionExpression: "attribute_not_exists(SK)",
        }),
      );
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
    }
  }

  async putRun(run: RunItem): Promise<void> {
    const item = RunItemSchema.parse(run);
    await this.doc.send(
      new PutCommand({
        TableName: this.table,
        Item: { ...item, GSI1PK: GSI1.runPk, GSI1SK: item.startedAt },
      }),
    );
  }

  /** Most recent runs first. */
  async listRuns(limit = 20): Promise<RunItem[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: GSI1.name,
        KeyConditionExpression: "GSI1PK = :pk",
        ExpressionAttributeValues: { ":pk": GSI1.runPk },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (res.Items ?? []).map((i) => RunItemSchema.parse(i));
  }

  async latestSuccessfulRun(): Promise<RunItem | null> {
    return (await this.listRuns(50)).find((r) => r.status === "succeeded") ?? null;
  }

  private async transact(
    TransactItems: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]>,
  ): Promise<WriteOutcome> {
    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems }));
      return "written";
    } catch (err) {
      if (
        err instanceof TransactionCanceledException &&
        err.CancellationReasons?.some((r) => r.Code === "ConditionalCheckFailed")
      ) {
        return "conflict";
      }
      throw err;
    }
  }

  private async queryAll(input: QueryCommandInput): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(new QueryCommand({ ...input, ExclusiveStartKey }));
      out.push(...(res.Items ?? []));
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
}
