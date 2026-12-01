import type { Trial, TrialSummary } from "@gte/shared";

/** Trial → the slim summary used by list, filters, chart and search. Pure; the only place this mapping lives. */
export function toSummary(t: Trial): TrialSummary {
  return {
    id: t.id,
    acronym: t.acronym,
    title: t.title,
    status: t.status,
    statusGroup: t.statusGroup,
    lastKnownStatus: t.lastKnownStatus,
    phases: t.phases,
    phaseGroup: t.phaseGroup,
    interventionTypes: t.interventionTypes,
    hasResults: t.hasResults,
    flags: t.flags,
    countries: t.countries,
    sponsor: t.sponsor.name,
    sponsorClass: t.sponsor.class,
    conditionTags: t.conditions.tags,
    interventionNames: [...new Set(t.interventions.map((i) => i.name))],
    start: t.dates.start,
    primaryCompletion: t.dates.primaryCompletion,
    lastUpdated: t.dates.lastUpdated,
    enrollment: t.enrollment,
    locationCount: t.locations.length,
  };
}
