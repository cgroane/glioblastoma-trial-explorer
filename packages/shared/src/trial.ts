import { z } from "zod";
import {
  ConditionTag,
  InterventionType,
  OverallStatus,
  Phase,
  PhaseGroup,
  QualityFlag,
  SponsorClass,
  StatusGroup,
} from "./enums.ts";

/**
 * The normalized trial — our own model, not ClinicalTrials.gov's. This is what lives in DynamoDB
 * (TRIAL#<id> / META) and what the web app renders. Design rules:
 *
 *  - `null` means "upstream didn't say". We never invent defaults (an unknown enrollment is null, not 0).
 *  - Uncertainty is data: dates carry precision + actual/estimated; flags summarize what's shaky.
 *  - Raw upstream text is preserved next to anything we derive (conditions.raw beside conditions.tags).
 *  - No personal contact data (site staff names/emails/phones). Readers are linked to the registry for
 *    contacts — we only publish what the interface needs.
 */

export const NctId = z.string().regex(/^NCT\d{8}$/, "expected an NCT id like NCT01234567");
export type NctId = z.infer<typeof NctId>;

/** ClinicalTrials.gov dates are either "YYYY-MM" or "YYYY-MM-DD"; we keep the precision explicit. */
export const PartialDate = z.object({
  date: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/),
  precision: z.enum(["month", "day"]),
  kind: z.enum(["actual", "estimated"]),
});
export type PartialDate = z.infer<typeof PartialDate>;

export const Location = z.object({
  facility: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string().nullable(),
  /** Site-level recruitment status; often absent upstream (only ~1/3 of sites report it). */
  status: z.string().nullable(),
  geo: z.object({ lat: z.number(), lon: z.number() }).nullable(),
});
export type Location = z.infer<typeof Location>;

export const Intervention = z.object({
  name: z.string(),
  type: InterventionType,
  description: z.string().nullable(),
  otherNames: z.array(z.string()),
});
export type Intervention = z.infer<typeof Intervention>;

export const Organization = z.object({ name: z.string(), class: SponsorClass });
export type Organization = z.infer<typeof Organization>;

export const Trial = z.object({
  id: NctId,
  acronym: z.string().nullable(),
  title: z.string(),
  officialTitle: z.string().nullable(),

  status: OverallStatus,
  statusGroup: StatusGroup,
  /** Only set when status is UNKNOWN: what the record said before it went unverified. */
  lastKnownStatus: OverallStatus.nullable(),
  /** "YYYY-MM" — when the sponsor last confirmed the status. */
  statusVerified: z.string().nullable(),
  whyStopped: z.string().nullable(),

  phases: z.array(Phase),
  phaseGroup: PhaseGroup,

  dates: z.object({
    start: PartialDate.nullable(),
    primaryCompletion: PartialDate.nullable(),
    completion: PartialDate.nullable(),
    firstPosted: z.string().nullable(),
    lastUpdated: z.string().nullable(),
  }),

  enrollment: z.object({
    count: z.number().int().nonnegative().nullable(),
    kind: z.enum(["actual", "estimated"]).nullable(),
  }),

  design: z.object({
    allocation: z.string().nullable(),
    interventionModel: z.string().nullable(),
    masking: z.string().nullable(),
    primaryPurpose: z.string().nullable(),
  }),

  conditions: z.object({
    raw: z.array(z.string()),
    tags: z.array(ConditionTag),
    /** MeSH terms assigned by the registry — a controlled vocabulary, useful for grouping. */
    mesh: z.array(z.string()),
  }),

  interventions: z.array(Intervention),
  /** Distinct intervention types, sorted — the many-to-many edge used for filtering and charting. */
  interventionTypes: z.array(InterventionType),

  sponsor: Organization,
  collaborators: z.array(Organization),

  eligibility: z.object({
    minAge: z.string().nullable(),
    maxAge: z.string().nullable(),
    sex: z.string().nullable(),
    healthyVolunteers: z.boolean().nullable(),
    criteria: z.string().nullable(),
  }),

  summary: z.string().nullable(),
  description: z.string().nullable(),

  locations: z.array(Location),
  countries: z.array(z.string()),

  hasResults: z.boolean(),
  flags: z.array(QualityFlag),

  /**
   * Transparency for human corrections (content/overrides.json). Readers can see that a field was edited and
   * why, instead of curated values silently replacing registry data.
   */
  curation: z.object({
    note: z.string().nullable(),
    overriddenFields: z.array(z.string()),
  }),

  source: z.object({
    registry: z.literal("clinicaltrials.gov"),
    url: z.url(),
    /** SHA-256 of the canonical raw payload — the change-detection key and the S3 claim-check pointer. */
    rawSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
});
export type Trial = z.infer<typeof Trial>;
