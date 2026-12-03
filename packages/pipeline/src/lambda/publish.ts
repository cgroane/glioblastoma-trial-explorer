import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { GLOSSARY, loadConfig } from "@gte/shared";
import type { DynamoDBStreamEvent } from "aws-lambda";
import overrides from "../../content/overrides.json" with { type: "json" };
import { buildContext } from "../context.ts";
import { DATASET_DESCRIPTION } from "../ctgov/query.ts";
import { runExport } from "../export/export.ts";
import { Overrides } from "../export/overrides.ts";
import { jsonLogger } from "../util.ts";
import { emitMetrics } from "./metrics.ts";

/**
 * Publisher: DynamoDB Stream → this Lambda → new snapshot in the site bucket.
 *
 * The stream is used as a *signal* ("trial data changed"), not as the data source: the export always reads
 * the full current state from the table. That makes it idempotent and order-independent — a duplicate or
 * out-of-order batch just produces the same snapshot (or "unchanged"). The event source mapping filters to
 * trial items only and batches for up to 60 s, so one nightly sync touching 12 trials → one publish.
 *
 * Failure policy:
 *  - infrastructure errors (S3/DynamoDB) → throw → the stream retries, then sends the batch to a DLQ (alarmed)
 *  - a guard refusal (e.g. trial count dropped 40%) → do NOT throw: retrying gives the same answer. Instead
 *    emit PublishRefused (alarmed) so a human looks at it, and the last good snapshot stays live.
 */
const config = loadConfig(process.env);
const ctx = buildContext(config);
const log = jsonLogger({ env: config.APP_ENV, job: "publish" });
const events = new EventBridgeClient({});
const curated = Overrides.parse(overrides);

export async function handler(event: DynamoDBStreamEvent) {
  log.info("publish triggered", { records: event.Records.length });
  const result = await runExport({
    repo: ctx.repo,
    siteStore: ctx.siteStore,
    env: config.APP_ENV,
    query: DATASET_DESCRIPTION,
    overrides: curated,
    glossary: GLOSSARY,
    maxDropPct: config.PUBLISH_MAX_DROP_PCT,
    log,
  });

  emitMetrics(config.APP_ENV, {
    SnapshotPublished: result.status === "published" ? 1 : 0,
    PublishRefused: result.status === "refused" ? 1 : 0,
  });

  if (result.status === "published") {
    // Announce it. Today a scheduled CI job rebuilds the site; an EventBridge rule can react to this
    // event directly (CodeBuild, or ISR revalidation) without changing this function.
    await events.send(
      new PutEventsCommand({
        Entries: [
          {
            Source: "gte.pipeline",
            DetailType: "SnapshotPublished",
            Detail: JSON.stringify({
              env: config.APP_ENV,
              snapshotId: result.manifest.snapshotId,
              trials: result.manifest.counts.trials,
            }),
          },
        ],
      }),
    );
  }
  return result.status === "refused"
    ? { status: result.status, reason: result.reason }
    : { status: result.status };
}
