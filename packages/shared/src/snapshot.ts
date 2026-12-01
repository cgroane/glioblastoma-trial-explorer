import { z } from "zod";
import { Trial } from "./trial.ts";

/**
 * Published snapshot layout (what the static site reads). Written by pipeline/src/export.ts.
 *
 *   data/manifest.json                     ← tiny, short-cached pointer to the current snapshot
 *   data/snapshots/<snapshotId>/index.json ← every trial's summary fields: list, filters, chart, search
 *   data/snapshots/<snapshotId>/trials/<NCT>.json ← full record for one trial (detail page)
 *
 * Why split index vs detail: the list/chart needs ~15 fields × 131 trials; detail pages need long text
 * (eligibility criteria median ≈5 KB, max ≈17 KB per trial). Shipping everything to the list page would
 * multiply its payload for text nobody reads there. Snapshot folders are immutable and versioned, so they
 * can be cached forever; only the manifest changes (see D-016 caching).
 */

export const SNAPSHOT_SCHEMA_VERSION = 1 as const;

/** The subset of Trial the list, filters, chart and client-side search need. Derived, never hand-written. */
export const TrialSummary = Trial.pick({
  id: true,
  acronym: true,
  title: true,
  status: true,
  statusGroup: true,
  lastKnownStatus: true,
  phases: true,
  phaseGroup: true,
  interventionTypes: true,
  hasResults: true,
  flags: true,
  countries: true,
}).extend({
  sponsor: z.string(),
  sponsorClass: Trial.shape.sponsor.shape.class,
  conditionTags: Trial.shape.conditions.shape.tags,
  interventionNames: z.array(z.string()),
  start: Trial.shape.dates.shape.start,
  primaryCompletion: Trial.shape.dates.shape.primaryCompletion,
  lastUpdated: Trial.shape.dates.shape.lastUpdated,
  enrollment: Trial.shape.enrollment,
  locationCount: z.number().int().nonnegative(),
});
export type TrialSummary = z.infer<typeof TrialSummary>;

export const SnapshotIndex = z.object({
  schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
  snapshotId: z.string(),
  trials: z.array(TrialSummary),
});
export type SnapshotIndex = z.infer<typeof SnapshotIndex>;

export const Manifest = z.object({
  schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
  env: z.enum(["dev", "staging", "prod"]),
  snapshotId: z.string(),
  /** When this snapshot was exported. The UI shows "data as of …" and warns when it gets stale. */
  generatedAt: z.iso.datetime(),
  source: z.object({
    registry: z.literal("clinicaltrials.gov"),
    query: z.string(),
    /** When the upstream data was last successfully fetched (≤ generatedAt). */
    fetchedAt: z.iso.datetime(),
  }),
  counts: z.object({ trials: z.number().int().nonnegative() }),
  paths: z.object({
    index: z.string(),
    trialTemplate: z.string(), // e.g. "snapshots/<id>/trials/{id}.json"
    glossary: z.string(),
  }),
  /** SHA-256 of index.json, so clients/CI can verify they got the file the manifest points at. */
  indexSha256: z.string().regex(/^[a-f0-9]{64}$/),
  /**
   * SHA-256 of the published *content* (trials + glossary), independent of snapshotId/timestamps. If a new
   * export has the same contentSha256 as the live manifest, publishing is skipped — no pointless rebuilds.
   */
  contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type Manifest = z.infer<typeof Manifest>;
