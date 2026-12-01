import { NctId, type Trial } from "@gte/shared";
import { z } from "zod";

/**
 * Single-table design. Access patterns come first; keys are derived from them.
 *
 *   PK                 SK                              entity   purpose
 *   ─────────────────  ──────────────────────────────  ───────  ─────────────────────────────────────────────
 *   TRIAL#<nct>        META                            trial    current normalized state (+ GSI1: all trials)
 *   TRIAL#<nct>        CHANGE#<iso-time>#<runId>       change   what changed in a sync (history, newest last)
 *   TRIAL#<nct>        RAWREF#<sha256>                 rawref   claim-check pointer to the raw payload in S3
 *   SYNC#<runId>       RUN                             run      sync audit record (+ GSI1: runs by time)
 *
 *   GSI1 (sparse — only items that set GSI1PK appear):
 *     GSI1PK = "TRIAL"     GSI1SK = <nct>          → list every trial without a Scan
 *     GSI1PK = "SYNC_RUN"  GSI1SK = <startedAt>    → most recent runs, newest first
 *
 * Access patterns:
 *   1. Everything about one trial (current + history + raw refs) → Query PK = TRIAL#<nct>
 *   2. History only                                              → Query PK, SK begins_with CHANGE#
 *   3. All current trials (export, sync diffing)                 → Query GSI1 TRIAL
 *   4. Latest sync runs (staleness, "data as of")                → Query GSI1 SYNC_RUN, descending
 *
 * Scale note: GSI1 "TRIAL" is a single partition key. Fine for hundreds or thousands of items; at large scale
 * it would be write-sharded (TRIAL#0..N) to avoid a hot partition.
 */

export const keys = {
  trial: (id: string) => ({ PK: `TRIAL#${id}`, SK: "META" as const }),
  change: (id: string, at: string, runId: string) => ({ PK: `TRIAL#${id}`, SK: `CHANGE#${at}#${runId}` }),
  rawRef: (id: string, sha: string) => ({ PK: `TRIAL#${id}`, SK: `RAWREF#${sha}` }),
  run: (runId: string) => ({ PK: `SYNC#${runId}`, SK: "RUN" as const }),
} as const;

export const GSI1 = { name: "GSI1", trialPk: "TRIAL", runPk: "SYNC_RUN" } as const;

/** Item schemas — data at rest is validated on read too, because it may predate the current code. */

export const TrialItem = z.object({
  PK: z.string(),
  SK: z.literal("META"),
  entity: z.literal("trial"),
  id: NctId,
  inCohort: z.boolean(),
  /** `${rawSha256}:v${normalizerVersion}` — the change-detection + optimistic-locking key. */
  contentKey: z.string(),
  normalizerVersion: z.number().int(),
  firstSeenAt: z.iso.datetime(),
  syncedAt: z.iso.datetime(),
  leftCohortAt: z.iso.datetime().nullable(),
  // Kept loose here; parsed against the Trial contract separately so a stale item can be detected & rewritten.
  data: z.unknown(),
});
export type TrialItem = z.infer<typeof TrialItem>;

export const FieldChange = z.object({ field: z.string(), from: z.unknown(), to: z.unknown() });
export type FieldChange = z.infer<typeof FieldChange>;

export const ChangeKind = z.enum(["added", "updated", "renormalized", "left_cohort", "rejoined"]);
export type ChangeKind = z.infer<typeof ChangeKind>;

export const ChangeItem = z.object({
  PK: z.string(),
  SK: z.string(),
  entity: z.literal("change"),
  id: NctId,
  runId: z.string(),
  at: z.iso.datetime(),
  kind: ChangeKind,
  fields: z.array(FieldChange),
});
export type ChangeItem = z.infer<typeof ChangeItem>;

export const RunStatus = z.enum(["running", "succeeded", "failed"]);

export const RunCounts = z.object({
  fetched: z.number().int(),
  valid: z.number().int(),
  quarantined: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  renormalized: z.number().int(),
  unchanged: z.number().int(),
  leftCohort: z.number().int(),
  rejoined: z.number().int(),
  conflicts: z.number().int(),
});
export type RunCounts = z.infer<typeof RunCounts>;

export const RunItem = z.object({
  PK: z.string(),
  SK: z.literal("RUN"),
  entity: z.literal("run"),
  runId: z.string(),
  source: z.enum(["fixtures", "live"]),
  status: RunStatus,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** When upstream data was fetched — becomes manifest.source.fetchedAt. */
  fetchedAt: z.iso.datetime().nullable(),
  counts: RunCounts.nullable(),
  /** First N quarantined records with reasons (capped to keep the item small). */
  quarantined: z.array(
    z.object({ id: z.string().nullable(), stage: z.string(), errors: z.array(z.string()) }),
  ),
  error: z.string().nullable(),
});
export type RunItem = z.infer<typeof RunItem>;

/** A trial as the rest of the pipeline sees it: storage metadata + the parsed contract (or null if stale). */
export interface StoredTrial {
  id: string;
  inCohort: boolean;
  contentKey: string;
  firstSeenAt: string;
  trial: Trial | null;
}
