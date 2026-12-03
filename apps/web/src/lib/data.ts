import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Glossary, Manifest, SnapshotIndex, Trial } from "@gte/shared";
import { cache } from "react";

/**
 * Build-time data access (server components only). Reads the snapshot copied into public/data and validates
 * it against the shared schemas — the third checkpoint of the data contract (ingest → export → build). If the
 * published files and the code disagree, the BUILD fails; a broken page never ships.
 *
 * React `cache` dedupes reads across the ~135 pages rendered in one build.
 */
const DATA_DIR = join(process.cwd(), "public", "data");

async function readJson(rel: string): Promise<unknown> {
  return JSON.parse(await readFile(join(DATA_DIR, rel), "utf8"));
}

export const getManifest = cache(
  async (): Promise<Manifest> => Manifest.parse(await readJson("manifest.json")),
);

export const getIndex = cache(async (): Promise<SnapshotIndex> => {
  const manifest = await getManifest();
  const index = SnapshotIndex.parse(await readJson(manifest.paths.index));
  if (index.snapshotId !== manifest.snapshotId || index.trials.length !== manifest.counts.trials) {
    throw new Error(
      `Snapshot mismatch: manifest ${manifest.snapshotId} (${manifest.counts.trials}) vs index ${index.snapshotId} (${index.trials.length})`,
    );
  }
  return index;
});

export const getTrial = cache(async (id: string): Promise<Trial> => {
  const manifest = await getManifest();
  return Trial.parse(await readJson(manifest.paths.trialTemplate.replace("{id}", id)));
});

export const getGlossary = cache(async (): Promise<Glossary> => {
  const manifest = await getManifest();
  return Glossary.parse(await readJson(manifest.paths.glossary));
});
