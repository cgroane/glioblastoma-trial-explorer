import type { Trial } from "@gte/shared";
import type { FieldChange } from "../db/items.ts";
import { canonicalJson } from "../hash.ts";

/**
 * Fields whose changes are meaningful to a reader ("status changed Recruiting → Completed", "start date
 * slipped"). Long free text (descriptions, eligibility) is excluded on purpose: it changes for typo fixes and
 * would drown the signal. The raw payload hash still catches *every* change; this only decides what we
 * describe in the history.
 */
const TRACKED: Record<string, (t: Trial) => unknown> = {
  title: (t) => t.title,
  status: (t) => t.status,
  lastKnownStatus: (t) => t.lastKnownStatus,
  whyStopped: (t) => t.whyStopped,
  phases: (t) => t.phases,
  "dates.start": (t) => t.dates.start,
  "dates.primaryCompletion": (t) => t.dates.primaryCompletion,
  "dates.completion": (t) => t.dates.completion,
  enrollment: (t) => t.enrollment,
  hasResults: (t) => t.hasResults,
  interventionTypes: (t) => t.interventionTypes,
  "conditions.tags": (t) => t.conditions.tags,
  locationCount: (t) => t.locations.length,
  countries: (t) => t.countries,
};

export function diffTrials(prev: Trial | null, next: Trial): FieldChange[] {
  if (!prev) return [];
  const changes: FieldChange[] = [];
  for (const [field, get] of Object.entries(TRACKED)) {
    const from = get(prev);
    const to = get(next);
    if (canonicalJson(from) !== canonicalJson(to)) changes.push({ field, from, to });
  }
  return changes;
}
