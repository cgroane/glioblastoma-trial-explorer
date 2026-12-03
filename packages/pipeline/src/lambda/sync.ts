import { loadConfig } from "@gte/shared";
import { buildContext } from "../context.ts";
import { runSync } from "../sync/sync.ts";
import { jsonLogger } from "../util.ts";
import { emitMetrics } from "./metrics.ts";

/**
 * Scheduled sync (EventBridge Scheduler → this Lambda, nightly).
 *
 * Config is parsed at module load (cold start), so a misconfigured function fails on its very first
 * invocation with a clear ConfigError instead of partway through a run. Clients are created once and reused
 * across warm invocations.
 *
 * A failed run THROWS: the invocation is then marked failed, so the Scheduler's retry policy, the Lambda
 * error alarm and the dead-letter queue all see it. (A failed run has already written nothing harmful —
 * see the guards in sync.ts.)
 */
const config = loadConfig(process.env);
const ctx = buildContext(config);
const log = jsonLogger({ env: config.APP_ENV, job: "sync" });

export async function handler() {
  const run = await runSync({ repo: ctx.repo, rawStore: ctx.rawStore, source: ctx.source, log });
  const c = run.counts;
  emitMetrics(
    config.APP_ENV,
    {
      SyncSucceeded: run.status === "succeeded" ? 1 : 0,
      SyncFailed: run.status === "failed" ? 1 : 0,
      TrialsChanged:
        (c?.added ?? 0) +
        (c?.updated ?? 0) +
        (c?.renormalized ?? 0) +
        (c?.leftCohort ?? 0) +
        (c?.rejoined ?? 0),
      TrialsQuarantined: c?.quarantined ?? 0,
      WriteConflicts: c?.conflicts ?? 0,
    },
    { runId: run.runId },
  );
  if (run.status !== "succeeded") throw new Error(`Sync ${run.runId} failed: ${run.error}`);
  return { runId: run.runId, counts: run.counts };
}
