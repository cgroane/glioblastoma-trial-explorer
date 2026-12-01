/**
 * Re-record the fixture used by dev and CI: one real API response for the dataset query.
 *
 *   npm run fixtures:refresh
 *
 * Fixtures make tests deterministic and offline. Refresh them deliberately (and review the diff) when you
 * want tests to see newer upstream data — never implicitly during a test run.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAllStudies } from "../ctgov/client.ts";
import { DATASET_DESCRIPTION, DATASET_QUERY } from "../ctgov/query.ts";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/ctgov/studies.json");

const studies = await fetchAllStudies({ log: console.warn });
const fixture = {
  recordedAt: new Date().toISOString(),
  description: DATASET_DESCRIPTION,
  query: DATASET_QUERY,
  studies,
};
await mkdir(dirname(FIXTURE), { recursive: true });
await writeFile(FIXTURE, `${JSON.stringify(fixture, null, 1)}\n`);
console.log(`Recorded ${studies.length} studies → ${FIXTURE}`);
