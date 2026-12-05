import { randomUUID } from "node:crypto";
import type { Trial } from "@gte/shared";
import type { ChangeKind, FieldChange, RunCounts, RunItem, StoredTrial } from "../db/items.ts";
import { keys } from "../db/items.ts";
import { ItemTooLargeError, type TrialRepository } from "../db/repository.ts";
import { NORMALIZER_VERSION, normalizeStudy } from "../normalize/normalize.ts";
import type { BlobStore } from "../storage.ts";
import { type Logger, mapLimit, silentLogger } from "../util.ts";
import { diffTrials } from "./diff.ts";
import type { StudySource } from "./source.ts";

export interface SyncOptions {
  repo: TrialRepository;
  rawStore: BlobStore;
  source: StudySource;
  now?: () => Date;
  runId?: string;
  log?: Logger;
  /** Abort (write nothing) if more than this % of fetched studies fail validation. */
  maxQuarantinePct?: number;
  /** Abort if more than this % of the current cohort would disappear in one run. */
  maxCohortDropPct?: number;
  concurrency?: number;
}

/** A guard tripped: the run stops before writing anything, and the previous data stays live. */
export class SyncAbortedError extends Error {
  override name = "SyncAbortedError";
}

const MAX_QUARANTINE_DETAILS = 25;

/**
 * Sync the cohort from the source into DynamoDB.
 *
 *  1. Record the run as "running" (if the process dies, a stuck "running" run is visible to alarms).
 *  2. Load + normalize every study; quarantine records that fail validation.
 *  3. Guards — abort with NO writes if the input looks wrong:
 *       • upstream returned nothing
 *       • too many records failed validation (upstream contract probably changed)
 *       • too much of the existing cohort would vanish at once
 *  4. For each valid trial, compare its contentKey (raw hash + normalizer version) to what's stored:
 *       unchanged → no write at all (so no Stream event, no rebuild)
 *       changed   → raw payload to object storage, claim-check ref, then META + CHANGE in one transaction
 *  5. Trials no longer returned → soft-deleted (kept with history, hidden from exports).
 *  6. Record the outcome with counts and the first few quarantine reasons.
 *
 * Idempotent: running it again with the same input writes nothing.
 */
export async function runSync(opts: SyncOptions): Promise<RunItem> {
  const {
    repo,
    rawStore,
    source,
    now = () => new Date(),
    log = silentLogger,
    maxQuarantinePct = 10,
    maxCohortDropPct = 20,
    concurrency = 8,
  } = opts;
  const startedAt = now().toISOString();
  const runId = opts.runId ?? `${startedAt.replace(/[-:.]/g, "").slice(0, 15)}Z-${randomUUID().slice(0, 8)}`;

  const counts: RunCounts = {
    fetched: 0,
    valid: 0,
    quarantined: 0,
    added: 0,
    updated: 0,
    renormalized: 0,
    unchanged: 0,
    leftCohort: 0,
    rejoined: 0,
    conflicts: 0,
  };
  const run: RunItem = {
    ...keys.run(runId),
    entity: "run",
    runId,
    source: source.name,
    status: "running",
    startedAt,
    finishedAt: null,
    fetchedAt: null,
    counts: null,
    quarantined: [],
    error: null,
  };
  const quarantine = (id: string | null, stage: string, errors: string[]) => {
    counts.quarantined++;
    if (run.quarantined.length < MAX_QUARANTINE_DETAILS) run.quarantined.push({ id, stage, errors });
    log.warn("quarantined", { runId, id, stage, errors });
  };

  await repo.putRun(run);
  log.info("sync started", { runId, source: source.name });

  try {
    const { studies, fetchedAt } = await source.load();
    run.fetchedAt = fetchedAt;
    counts.fetched = studies.length;
    if (studies.length === 0) throw new SyncAbortedError("Source returned 0 studies — refusing to sync");

    // ── Normalize & validate ────────────────────────────────────────────────────────────────────────────
    const valid = new Map<string, { trial: Trial; rawCanonical: string }>();
    const returned = new Set<string>();
    let unreadableId = false;
    for (const result of studies.map(normalizeStudy)) {
      if (!result.ok) {
        quarantine(result.id, result.stage, result.errors);
        if (!result.id) {
          unreadableId = true;
        } else returned.add(result.id);
      } else if (valid.has(result.trial.id)) {
        quarantine(result.trial.id, "duplicate", ["duplicate id in source"]);
      } else {
        valid.set(result.trial.id, result);
        returned.add(result.trial.id);
      }
    }
    counts.valid = valid.size;

    const quarantinePct = (counts.quarantined / counts.fetched) * 100;
    if (quarantinePct > maxQuarantinePct) {
      throw new SyncAbortedError(
        `${counts.quarantined}/${counts.fetched} studies failed validation (${quarantinePct.toFixed(1)}% > ${maxQuarantinePct}%) — upstream format may have changed`,
      );
    }

    // ── Compare with what's stored ──────────────────────────────────────────────────────────────────────
    const existing = new Map((await repo.listTrials()).map((t) => [t.id, t]));
    const cohort = [...existing.values()].filter((t) => t.inCohort);
    const leaving = unreadableId ? [] : cohort.filter((t) => !returned.has(t.id));
    if (unreadableId) log.warn("skipping cohort removals: a source record had no readable id", { runId });

    if (cohort.length > 0) {
      const dropPct = (leaving.length / cohort.length) * 100;
      if (dropPct > maxCohortDropPct) {
        throw new SyncAbortedError(
          `${leaving.length}/${cohort.length} trials would leave the cohort (${dropPct.toFixed(1)}% > ${maxCohortDropPct}%) — refusing`,
        );
      }
    }

    // ── Write changes ───────────────────────────────────────────────────────────────────────────────────
    const at = now().toISOString();
    await mapLimit([...valid.values()], concurrency, async ({ trial, rawCanonical }) => {
      const prev = existing.get(trial.id);
      const contentKey = `${trial.source.rawSha256}:v${NORMALIZER_VERSION}`;
      const plan = planChange(prev, trial, contentKey);
      if (!plan) {
        counts.unchanged++;
        return;
      }

      // Raw payload first: the pointer we're about to store must never dangle.
      const objectKey = `raw/${trial.id}/${trial.source.rawSha256}.json`;
      await rawStore.put(objectKey, rawCanonical, { contentType: "application/json" });
      await repo.putRawRef({ id: trial.id, sha: trial.source.rawSha256, objectKey, runId, at });

      try {
        const outcome = await repo.writeTrial({
          trial,
          contentKey,
          normalizerVersion: NORMALIZER_VERSION,
          expectedContentKey: prev?.contentKey ?? null,
          firstSeenAt: prev?.firstSeenAt ?? at,
          at,
          runId,
          change: plan,
        });
        if (outcome === "conflict") {
          counts.conflicts++;
          log.warn("write conflict — another writer changed this trial; next run will reconcile", {
            runId,
            id: trial.id,
          });
        } else {
          counts[countKey(plan.kind)]++;
        }
      } catch (err) {
        if (err instanceof ItemTooLargeError) quarantine(trial.id, "storage", [err.message]);
        else throw err;
      }
    });

    for (const t of leaving) {
      const outcome = await repo.markLeftCohort({ id: t.id, expectedContentKey: t.contentKey, at, runId });
      if (outcome === "conflict") counts.conflicts++;
      else counts.leftCohort++;
    }

    run.status = "succeeded";
  } catch (err) {
    run.status = "failed";
    run.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.error("sync failed", { runId, error: run.error });
  } finally {
    run.finishedAt = now().toISOString();
    run.counts = counts;
    await repo.putRun(run);
    log.info("sync finished", { runId, status: run.status, ...counts });
  }
  return run;
}

/** Decide what (if anything) to write for one incoming trial. null = unchanged. */
export function planChange(
  prev: StoredTrial | undefined,
  next: Trial,
  contentKey: string,
): { kind: ChangeKind; fields: FieldChange[] } | null {
  if (!prev) return { kind: "added", fields: [] };
  if (!prev.inCohort) {
    return {
      kind: "rejoined",
      fields: [{ field: "inCohort", from: false, to: true }, ...diffTrials(prev.trial, next)],
    };
  }
  if (prev.contentKey === contentKey && prev.trial) return null;
  const sameRaw = prev.contentKey.split(":")[0] === next.source.rawSha256;
  // Same upstream bytes but different key → our normalizer changed (or stored data is stale): rewrite it,
  // but label it so history doesn't claim the *registry* changed.
  return { kind: sameRaw ? "renormalized" : "updated", fields: diffTrials(prev.trial, next) };
}

function countKey(kind: ChangeKind): keyof RunCounts {
  switch (kind) {
    case "added":
      return "added";
    case "updated":
      return "updated";
    case "renormalized":
      return "renormalized";
    case "rejoined":
      return "rejoined";
    case "left_cohort":
      return "leftCohort";
  }
}
