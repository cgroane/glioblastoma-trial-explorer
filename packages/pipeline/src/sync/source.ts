import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type FetchOptions, fetchAllStudies } from "../ctgov/client.ts";

export interface StudySource {
  readonly name: "fixtures" | "live";
  load(): Promise<{ studies: unknown[]; fetchedAt: string }>;
}

export const FIXTURE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/ctgov/studies.json",
);

const Fixture = z.object({ recordedAt: z.iso.datetime(), studies: z.array(z.unknown()) });

/** Recorded API response — deterministic and offline. Used in dev and CI. */
export function fixtureSource(path = FIXTURE_PATH): StudySource {
  return {
    name: "fixtures",
    async load() {
      const fixture = Fixture.parse(JSON.parse(await readFile(path, "utf8")));
      return { studies: fixture.studies, fetchedAt: fixture.recordedAt };
    },
  };
}

/** The real ClinicalTrials.gov API. Used in staging and prod. */
export function liveSource(opts: FetchOptions = {}, now = () => new Date()): StudySource {
  return {
    name: "live",
    async load() {
      const studies = await fetchAllStudies(opts);
      return { studies, fetchedAt: now().toISOString() };
    },
  };
}

/** Test helper: an in-memory source. */
export function staticSource(studies: unknown[], fetchedAt = new Date().toISOString()): StudySource {
  return { name: "fixtures", load: async () => ({ studies, fetchedAt }) };
}
