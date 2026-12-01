import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NctId, Trial } from "@gte/shared";
import { z } from "zod";

/**
 * Human corrections to registry data, kept in git (content/overrides.json) and applied at export time.
 *
 * - Only a small allow-list of fields can be patched (`.strict()` rejects anything else), so an override
 *   can't quietly rewrite status, dates or phases — those must come from the registry.
 * - Every override carries a note, author and date, and the trial records which fields were overridden,
 *   so the UI can show "edited by curator" instead of hiding the edit.
 * - Overrides never touch DynamoDB, so a re-sync can't overwrite them.
 */
export const OverridePatch = Trial.pick({ title: true, acronym: true, summary: true, whyStopped: true })
  .partial()
  .strict();

export const Override = z.object({
  id: NctId,
  patch: OverridePatch,
  note: z.string().min(1),
  author: z.string().min(1),
  date: z.iso.date(),
});
export type Override = z.infer<typeof Override>;
export const Overrides = z.array(Override);

export const OVERRIDES_PATH = join(dirname(fileURLToPath(import.meta.url)), "../../content/overrides.json");

export async function loadOverrides(path = OVERRIDES_PATH): Promise<Override[]> {
  return Overrides.parse(JSON.parse(await readFile(path, "utf8")));
}

/** Apply overrides; returns patched trials plus overrides that matched nothing (stale — worth a warning). */
export function applyOverrides(
  trials: Trial[],
  overrides: Override[],
): { trials: Trial[]; unmatched: string[] } {
  const byId = new Map(overrides.map((o) => [o.id, o]));
  const matched = new Set<string>();
  const out = trials.map((t) => {
    const o = byId.get(t.id);
    if (!o) return t;
    matched.add(t.id);
    return Trial.parse({
      ...t,
      ...o.patch,
      curation: { note: o.note, overriddenFields: Object.keys(o.patch).sort() },
    });
  });
  return { trials: out, unmatched: overrides.filter((o) => !matched.has(o.id)).map((o) => o.id) };
}
