import { z } from "zod";

/**
 * Upstream vocabularies from ClinicalTrials.gov API v2, plus the reader-facing groupings we derive from them.
 *
 * Upstream enums are listed exhaustively (including values our dataset doesn't currently contain) so a
 * legitimate-but-rare value never fails validation. A value NOT in these lists means the upstream contract
 * changed — the sync quarantines that record instead of guessing (see pipeline/src/sync.ts).
 */

export const OverallStatus = z.enum([
  "NOT_YET_RECRUITING",
  "RECRUITING",
  "ENROLLING_BY_INVITATION",
  "ACTIVE_NOT_RECRUITING",
  "SUSPENDED",
  "TERMINATED",
  "COMPLETED",
  "WITHDRAWN",
  "UNKNOWN",
  // Expanded-access-only statuses; not expected for interventional trials but valid upstream.
  "AVAILABLE",
  "NO_LONGER_AVAILABLE",
  "TEMPORARILY_NOT_AVAILABLE",
  "APPROVED_FOR_MARKETING",
  "WITHHELD",
]);
export type OverallStatus = z.infer<typeof OverallStatus>;

/**
 * Reader-facing status buckets. Nine upstream statuses is too many to scan or chart; these answer
 * "can I still join, is it running, did it finish, did it stop early, or do we not actually know?"
 */
export const StatusGroup = z.enum([
  "open",
  "running",
  "paused",
  "finished",
  "stopped_early",
  "unverified",
  "other",
]);
export type StatusGroup = z.infer<typeof StatusGroup>;

export const STATUS_GROUP: Record<OverallStatus, StatusGroup> = {
  NOT_YET_RECRUITING: "open",
  RECRUITING: "open",
  ENROLLING_BY_INVITATION: "open",
  ACTIVE_NOT_RECRUITING: "running",
  SUSPENDED: "paused",
  COMPLETED: "finished",
  TERMINATED: "stopped_early",
  WITHDRAWN: "stopped_early",
  // UNKNOWN = past its completion date and not verified for 2+ years. We surface that honestly.
  UNKNOWN: "unverified",
  AVAILABLE: "other",
  NO_LONGER_AVAILABLE: "other",
  TEMPORARILY_NOT_AVAILABLE: "other",
  APPROVED_FOR_MARKETING: "other",
  WITHHELD: "other",
};

export const Phase = z.enum(["EARLY_PHASE1", "PHASE1", "PHASE2", "PHASE3", "PHASE4", "NA"]);
export type Phase = z.infer<typeof Phase>;

/**
 * One value per trial for charting. Combined phases ("PHASE1|PHASE2") get their own group rather than being
 * double-counted or silently collapsed. "not_applicable" (upstream NA — e.g. device/behavioral trials that
 * have no FDA phase) is deliberately distinct from "unspecified" (phase genuinely missing).
 */
export const PhaseGroup = z.enum([
  "early_1",
  "1",
  "1_2",
  "2",
  "2_3",
  "3",
  "4",
  "not_applicable",
  "unspecified",
]);
export type PhaseGroup = z.infer<typeof PhaseGroup>;

export const InterventionType = z.enum([
  "BEHAVIORAL",
  "BIOLOGICAL",
  "COMBINATION_PRODUCT",
  "DEVICE",
  "DIAGNOSTIC_TEST",
  "DIETARY_SUPPLEMENT",
  "DRUG",
  "GENETIC",
  "PROCEDURE",
  "RADIATION",
  "OTHER",
]);
export type InterventionType = z.infer<typeof InterventionType>;

export const SponsorClass = z.enum([
  "NIH",
  "FED",
  "OTHER_GOV",
  "INDIV",
  "INDUSTRY",
  "NETWORK",
  "AMBIG",
  "OTHER",
  "UNKNOWN",
]);
export type SponsorClass = z.infer<typeof SponsorClass>;

/**
 * Canonical condition tags. Sponsors type conditions free-form: our 131 trials use 140+ distinct strings,
 * including 45 spellings of "recurrent glioblastoma", biomarkers ("IDH1 Mutation"), drug classes
 * ("PARP Inhibitor") and even "Phase 1". Tags are derived by rules in pipeline/src/normalize/conditions.ts and
 * span four independent axes; the raw strings are always kept alongside so nothing is lost.
 */
export const CONDITION_TAG_AXES = {
  setting: ["recurrent", "progressive", "newly_diagnosed"],
  disease: ["glioblastoma", "gliosarcoma", "astrocytoma_grade_4", "other_glioma"],
  biomarker: ["idh_wildtype", "idh_mutant", "mgmt_methylated", "mgmt_unmethylated", "egfr_altered"],
  // Multi-cancer trials (e.g. a drug tested in glioblastoma AND breast/prostate cancer) — readers should know.
  scope: ["other_cancer"],
} as const;

export const ConditionTag = z.enum([
  ...CONDITION_TAG_AXES.setting,
  ...CONDITION_TAG_AXES.disease,
  ...CONDITION_TAG_AXES.biomarker,
  ...CONDITION_TAG_AXES.scope,
]);
export type ConditionTag = z.infer<typeof ConditionTag>;

/**
 * Data-quality flags, computed once in the pipeline so every surface (list badges, detail page, the
 * completeness chart) tells the same story about what's missing or uncertain.
 */
export const QualityFlag = z.enum([
  "status_unverified",
  "start_date_estimated",
  "dates_month_precision",
  "enrollment_estimated",
  "enrollment_missing",
  "no_locations",
  "no_detailed_description",
]);
export type QualityFlag = z.infer<typeof QualityFlag>;
