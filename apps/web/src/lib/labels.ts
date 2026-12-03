import type {
  ConditionTag,
  InterventionType,
  OverallStatus,
  PartialDate,
  PhaseGroup,
  QualityFlag,
  StatusGroup,
} from "@gte/shared";

/**
 * Every reader-facing label in one place. Upstream codes (ACTIVE_NOT_RECRUITING) never reach the screen.
 * `glossary` links a label to its definition (see components/Term.tsx).
 */

export const STATUS_GROUP_ORDER: StatusGroup[] = [
  "open",
  "running",
  "paused",
  "finished",
  "stopped_early",
  "unverified",
  "other",
];

export const STATUS_GROUP: Record<StatusGroup, { label: string; short: string; hint: string }> = {
  open: {
    label: "Open to enrollment",
    short: "Open",
    hint: "Recruiting, about to recruit, or by invitation",
  },
  running: { label: "Ongoing, not enrolling", short: "Ongoing", hint: "Treating or following participants" },
  paused: { label: "Paused", short: "Paused", hint: "Temporarily suspended" },
  finished: { label: "Completed", short: "Completed", hint: "Ended as planned" },
  stopped_early: { label: "Stopped early", short: "Stopped", hint: "Terminated or withdrawn" },
  unverified: {
    label: "Status unverified",
    short: "Unverified",
    hint: "Not confirmed by the sponsor in 2+ years",
  },
  other: { label: "Other", short: "Other", hint: "Expanded-access statuses" },
};

export const STATUS: Record<OverallStatus, { label: string; glossary: string }> = {
  RECRUITING: { label: "Recruiting", glossary: "recruiting" },
  NOT_YET_RECRUITING: { label: "Not yet recruiting", glossary: "not-yet-recruiting" },
  ENROLLING_BY_INVITATION: { label: "Enrolling by invitation", glossary: "enrolling-by-invitation" },
  ACTIVE_NOT_RECRUITING: { label: "Active, not recruiting", glossary: "active-not-recruiting" },
  SUSPENDED: { label: "Suspended", glossary: "suspended" },
  COMPLETED: { label: "Completed", glossary: "completed" },
  TERMINATED: { label: "Terminated", glossary: "terminated" },
  WITHDRAWN: { label: "Withdrawn", glossary: "withdrawn" },
  UNKNOWN: { label: "Unknown status", glossary: "unknown-status" },
  AVAILABLE: { label: "Available", glossary: "" },
  NO_LONGER_AVAILABLE: { label: "No longer available", glossary: "" },
  TEMPORARILY_NOT_AVAILABLE: { label: "Temporarily not available", glossary: "" },
  APPROVED_FOR_MARKETING: { label: "Approved for marketing", glossary: "" },
  WITHHELD: { label: "Withheld", glossary: "" },
};

export const PHASE_GROUP_ORDER: PhaseGroup[] = [
  "early_1",
  "1",
  "1_2",
  "2",
  "2_3",
  "3",
  "4",
  "not_applicable",
  "unspecified",
];

export const PHASE_GROUP: Record<PhaseGroup, { label: string; short: string; glossary: string }> = {
  early_1: { label: "Early Phase 1", short: "Early 1", glossary: "early-phase-1" },
  "1": { label: "Phase 1", short: "1", glossary: "phase-1" },
  "1_2": { label: "Phase 1/2", short: "1/2", glossary: "phase-1-2" },
  "2": { label: "Phase 2", short: "2", glossary: "phase-2" },
  "2_3": { label: "Phase 2/3", short: "2/3", glossary: "phase-3" },
  "3": { label: "Phase 3", short: "3", glossary: "phase-3" },
  "4": { label: "Phase 4", short: "4", glossary: "phase-3" },
  not_applicable: { label: "No phase (N/A)", short: "N/A", glossary: "phase-na" },
  unspecified: { label: "Not specified", short: "?", glossary: "" },
};

export const INTERVENTION: Record<InterventionType, string> = {
  DRUG: "Drug",
  BIOLOGICAL: "Biological (e.g. vaccine, cell therapy)",
  PROCEDURE: "Procedure / surgery",
  RADIATION: "Radiation",
  DEVICE: "Device",
  OTHER: "Other",
  COMBINATION_PRODUCT: "Combination product",
  BEHAVIORAL: "Behavioral",
  GENETIC: "Genetic",
  DIAGNOSTIC_TEST: "Diagnostic test",
  DIETARY_SUPPLEMENT: "Dietary supplement",
};

/** Tags readers can filter by. "recurrent" + "glioblastoma" apply to every trial in the cohort, so they're omitted. */
export const FILTERABLE_TAGS: { tag: ConditionTag; label: string; glossary?: string }[] = [
  { tag: "newly_diagnosed", label: "Also enrolls newly diagnosed" },
  { tag: "progressive", label: "Mentions progressive disease", glossary: "recurrent" },
  { tag: "other_glioma", label: "Also enrolls other gliomas" },
  { tag: "gliosarcoma", label: "Gliosarcoma", glossary: "gliosarcoma" },
  { tag: "astrocytoma_grade_4", label: "Astrocytoma, grade 4", glossary: "astrocytoma-grade-4" },
  { tag: "idh_wildtype", label: "IDH-wildtype", glossary: "idh" },
  { tag: "idh_mutant", label: "IDH-mutant", glossary: "idh" },
  { tag: "mgmt_unmethylated", label: "MGMT unmethylated", glossary: "mgmt" },
  { tag: "mgmt_methylated", label: "MGMT methylated", glossary: "mgmt" },
  { tag: "egfr_altered", label: "EGFR-altered", glossary: "egfr" },
  { tag: "other_cancer", label: "Also enrolls other cancers" },
];

export const FLAG: Record<QualityFlag, { label: string; explain: string }> = {
  status_unverified: {
    label: "Status unverified",
    explain:
      "The sponsor hasn't confirmed this trial's status in over two years. Details may be out of date.",
  },
  start_date_estimated: {
    label: "Estimated start",
    explain: "The start date is a plan, not a confirmed date.",
  },
  dates_month_precision: {
    label: "Month-only dates",
    explain: "Some dates were reported only to the month, so we show month and year.",
  },
  enrollment_estimated: {
    label: "Target enrollment",
    explain: "The participant count is a target, not the number actually enrolled.",
  },
  enrollment_missing: { label: "No enrollment figure", explain: "The registry gives no participant count." },
  no_locations: { label: "No sites listed", explain: "The registry lists no study locations." },
  no_detailed_description: {
    label: "Brief description only",
    explain: "The registry has a short summary but no detailed description.",
  },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mar 2021" / "Mar 14, 2021" — never invents a day that upstream didn't give. Pure, so SSR and client agree. */
export function formatPartialDate(d: Pick<PartialDate, "date" | "precision"> | null): string {
  if (!d) return "Not reported";
  const [y, m, day] = d.date.split("-");
  const month = MONTHS[Number(m) - 1] ?? m;
  return d.precision === "day" ? `${month} ${Number(day)}, ${y}` : `${month} ${y}`;
}

/** "2026-08-10" → "Aug 10, 2026". */
export function formatIsoDate(iso: string | null): string {
  if (!iso) return "Not reported";
  return formatPartialDate({ date: iso.slice(0, 10), precision: iso.length >= 10 ? "day" : "month" });
}

export function formatCount(n: number | null): string {
  return n === null ? "Not reported" : n.toLocaleString("en-US");
}
