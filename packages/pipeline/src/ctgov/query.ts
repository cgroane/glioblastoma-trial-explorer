/**
 * The dataset definition — the ONE place the cohort is defined. The live sync, the fixture recorder and the
 * published manifest all read it, so "what's in the dataset" can't drift between environments.
 *
 * Cohort: interventional trials for recurrent glioblastoma that started on/after 2020-01-01
 * (131 trials when chosen on 2026-12-01). See docs/data-model.md for why, and for the known gap: trials
 * enrolling recurrent patients but labelled only "Glioblastoma" are not matched.
 */
export const DATASET_QUERY = {
  "query.cond": "glioblastoma",
  "filter.advanced":
    'AREA[StudyType]INTERVENTIONAL AND AREA[Condition]"recurrent glioblastoma" AND AREA[StartDate]RANGE[2020-01-01,MAX]',
  // Only the sections we use. Results sections are large (adverse-event tables) and we only need `hasResults`.
  fields: "protocolSection,derivedSection,hasResults",
} as const;

/** Human-readable form stored in the manifest so readers can see exactly what was queried. */
export const DATASET_DESCRIPTION =
  "ClinicalTrials.gov: interventional studies, condition 'recurrent glioblastoma', start date ≥ 2020-01-01";

export const CTGOV_BASE_URL = "https://clinicaltrials.gov/api/v2";
