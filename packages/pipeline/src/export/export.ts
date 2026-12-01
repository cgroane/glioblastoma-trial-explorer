import { type Glossary, Manifest, SNAPSHOT_SCHEMA_VERSION, SnapshotIndex, type Trial } from "@gte/shared";
import type { TrialRepository } from "../db/repository.ts";
import { canonicalJson, sha256 } from "../hash.ts";
import type { BlobStore } from "../storage.ts";
import { type Logger, mapLimit, silentLogger } from "../util.ts";
import { applyOverrides, type Override } from "./overrides.ts";
import { toSummary } from "./summary.ts";

/**
 * Cache-Control per object type (D-016). Snapshot files are content-versioned and never rewritten, so they can
 * be cached forever. The manifest is the only mutable pointer, so it's cached briefly.
 */
export const CACHE = {
  immutable: "public, max-age=31536000, immutable",
  manifest: "public, max-age=60, stale-while-revalidate=300",
} as const;

export const MANIFEST_KEY = "data/manifest.json";

export interface ExportOptions {
  repo: TrialRepository;
  siteStore: BlobStore;
  env: "dev" | "staging" | "prod";
  query: string;
  overrides: Override[];
  glossary: Glossary;
  /** Refuse to publish if the trial count drops more than this % vs the live manifest. */
  maxDropPct: number;
  /** Bypass the drop guard and the no-change skip. For deliberate operator action only. */
  force?: boolean;
  now?: () => Date;
  log?: Logger;
  concurrency?: number;
}

export type ExportResult =
  | { status: "published"; manifest: Manifest }
  | { status: "unchanged"; manifest: Manifest }
  | { status: "refused"; reason: string };

/**
 * DynamoDB → immutable snapshot + manifest pointer.
 *
 * Order of writes is the atomicity guarantee: every snapshot file is uploaded BEFORE the manifest is
 * switched to point at it. A reader (or a failed upload halfway through) sees either the old snapshot or the
 * complete new one — never a mix. Old snapshots stay in place, so rollback = re-point the manifest.
 */
export async function runExport(opts: ExportOptions): Promise<ExportResult> {
  const { repo, siteStore, env, now = () => new Date(), log = silentLogger, concurrency = 16 } = opts;

  const stored = (await repo.listTrials()).filter((t) => t.inCohort);
  const stale = stored.filter((t) => t.trial === null);
  if (stale.length) {
    return refuse(`${stale.length} stored trials don't match the current schema — run a sync first`);
  }
  if (stored.length === 0) return refuse("No trials in the cohort — refusing to publish an empty site");

  const lastRun = await repo.latestSuccessfulRun();
  if (!lastRun?.fetchedAt) return refuse("No successful sync on record — nothing trustworthy to publish");

  const { trials, unmatched } = applyOverrides(
    stored.map((t) => t.trial as Trial).sort((a, b) => a.id.localeCompare(b.id)),
    opts.overrides,
  );
  if (unmatched.length) log.warn("overrides matched no trial in the cohort", { unmatched });

  const contentSha256 = sha256(canonicalJson({ trials, glossary: opts.glossary }));
  const live = await readManifest(siteStore, log);

  if (live && !opts.force) {
    if (live.contentSha256 === contentSha256) {
      log.info("content unchanged — skipping publish", { snapshotId: live.snapshotId });
      return { status: "unchanged", manifest: live };
    }
    const floor = live.counts.trials * (1 - opts.maxDropPct / 100);
    if (trials.length < floor) {
      return refuse(
        `Trial count would drop from ${live.counts.trials} to ${trials.length} (more than ${opts.maxDropPct}%) — refusing; re-run with force if intended`,
      );
    }
  }

  const generatedAt = now().toISOString();
  const snapshotId = `${generatedAt.replace(/[-:]/g, "").slice(0, 13)}Z-${contentSha256.slice(0, 8)}`;
  const base = `snapshots/${snapshotId}`;

  const index = SnapshotIndex.parse({
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    snapshotId,
    trials: trials.map(toSummary),
  });
  const indexJson = JSON.stringify(index);
  const json = { contentType: "application/json", cacheControl: CACHE.immutable };

  // 1. Immutable snapshot files (detail pages, glossary, index)…
  await mapLimit(trials, concurrency, (t) =>
    siteStore.put(`data/${base}/trials/${t.id}.json`, JSON.stringify(t), json),
  );
  await siteStore.put(`data/${base}/glossary.json`, JSON.stringify(opts.glossary), json);
  await siteStore.put(`data/${base}/index.json`, indexJson, json);

  // 2. …then, last, the pointer.
  const manifest = Manifest.parse({
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    env,
    snapshotId,
    generatedAt,
    source: { registry: "clinicaltrials.gov", query: opts.query, fetchedAt: lastRun.fetchedAt },
    counts: { trials: trials.length },
    paths: {
      index: `${base}/index.json`,
      trialTemplate: `${base}/trials/{id}.json`,
      glossary: `${base}/glossary.json`,
    },
    indexSha256: sha256(indexJson),
    contentSha256,
  } satisfies Manifest);
  await siteStore.put(MANIFEST_KEY, JSON.stringify(manifest, null, 2), {
    contentType: "application/json",
    cacheControl: CACHE.manifest,
  });

  log.info("published snapshot", { snapshotId, trials: trials.length, store: siteStore.description });
  return { status: "published", manifest };

  function refuse(reason: string): ExportResult {
    log.error("export refused", { reason });
    return { status: "refused", reason };
  }
}

async function readManifest(store: BlobStore, log: Logger): Promise<Manifest | null> {
  const raw = await store.get(MANIFEST_KEY);
  if (raw === null) return null;
  const parsed = Manifest.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    // A corrupt live manifest shouldn't block recovery — publishing a valid one is the fix.
    log.warn("live manifest is invalid; treating as absent", { error: parsed.error.message });
    return null;
  }
  return parsed.data;
}
