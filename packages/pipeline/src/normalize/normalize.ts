import { ConditionTag, type Location, type QualityFlag, STATUS_GROUP, Trial } from "@gte/shared";
import { RawStudy } from "../ctgov/raw-schema.ts";
import { canonicalJson, sha256 } from "../hash.ts";
import { tagConditions } from "./conditions.ts";
import { cleanText, normalizePhases, phaseGroupOf, toPartialDate, uniqSorted } from "./fields.ts";

/**
 * Bump whenever normalization logic changes in a way that changes output (new tag rule, new field, bug fix).
 * Change detection keys on raw-content hash AND this version: same upstream bytes + newer code must still
 * be rewritten, or improvements would never reach already-stored trials.
 */
export const NORMALIZER_VERSION = 1;

export type NormalizeResult =
  | { ok: true; trial: Trial; rawCanonical: string }
  | { ok: false; id: string | null; stage: "raw" | "normalized"; errors: string[] };

/**
 * Raw upstream study → our Trial. Validated on both sides:
 *  1. input against RawStudy (did upstream send what we understand?)
 *  2. output against Trial  (did *we* produce what the contract promises?)
 * Failures return a structured result instead of throwing, so one bad record can be quarantined while the
 * rest of the batch proceeds (the sync decides whether the failure rate is acceptable).
 */
export function normalizeStudy(raw: unknown): NormalizeResult {
  const parsed = RawStudy.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, id: guessId(raw), stage: "raw", errors: formatIssues(parsed.error.issues) };
  }

  const s = parsed.data;
  const p = s.protocolSection;
  const id = p.identificationModule.nctId;
  const status = p.statusModule.overallStatus;
  const phases = normalizePhases(p.designModule?.phases);
  const enrollment = p.designModule?.enrollmentInfo;
  const interventions = (p.armsInterventionsModule?.interventions ?? []).map((i) => ({
    name: i.name.trim(),
    type: i.type,
    description: cleanText(i.description),
    otherNames: uniqSorted((i.otherNames ?? []).map((n) => n.trim()).filter(Boolean)),
  }));
  const locations: Location[] = (p.contactsLocationsModule?.locations ?? []).map((l) => ({
    facility: cleanText(l.facility),
    city: cleanText(l.city),
    state: cleanText(l.state),
    country: cleanText(l.country),
    status: cleanText(l.status),
    geo: l.geoPoint ? { lat: l.geoPoint.lat, lon: l.geoPoint.lon } : null,
  }));
  const rawConditions = (p.conditionsModule?.conditions ?? []).map((c) => c.trim()).filter(Boolean);
  const dates = {
    start: toPartialDate(p.statusModule.startDateStruct),
    primaryCompletion: toPartialDate(p.statusModule.primaryCompletionDateStruct),
    completion: toPartialDate(p.statusModule.completionDateStruct),
    firstPosted: p.statusModule.studyFirstPostDateStruct?.date ?? null,
    lastUpdated: p.statusModule.lastUpdatePostDateStruct?.date ?? null,
  };
  const description = cleanText(p.descriptionModule?.detailedDescription);
  const enrollmentCount = enrollment?.count ?? null;
  const enrollmentKind = enrollment?.type ? (enrollment.type === "ACTUAL" ? "actual" : "estimated") : null;

  const flags: QualityFlag[] = [];
  if (status === "UNKNOWN") flags.push("status_unverified");
  if (dates.start?.kind === "estimated") flags.push("start_date_estimated");
  if ([dates.start, dates.primaryCompletion, dates.completion].some((d) => d?.precision === "month")) {
    flags.push("dates_month_precision");
  }
  if (enrollmentKind === "estimated") flags.push("enrollment_estimated");
  if (enrollmentCount === null) flags.push("enrollment_missing");
  if (locations.length === 0) flags.push("no_locations");
  if (!description) flags.push("no_detailed_description");

  const rawCanonical = canonicalJson(raw);
  const sponsor = p.sponsorCollaboratorsModule?.leadSponsor;

  const candidate: Trial = {
    id,
    acronym: cleanText(p.identificationModule.acronym),
    title: p.identificationModule.briefTitle.trim(),
    officialTitle: cleanText(p.identificationModule.officialTitle),

    status,
    statusGroup: STATUS_GROUP[status],
    lastKnownStatus: status === "UNKNOWN" ? (p.statusModule.lastKnownStatus ?? null) : null,
    statusVerified: p.statusModule.statusVerifiedDate ?? null,
    whyStopped: cleanText(p.statusModule.whyStopped),

    phases,
    phaseGroup: phaseGroupOf(phases),
    dates,
    enrollment: { count: enrollmentCount, kind: enrollmentKind },
    design: {
      allocation: p.designModule?.designInfo?.allocation ?? null,
      interventionModel: p.designModule?.designInfo?.interventionModel ?? null,
      masking: p.designModule?.designInfo?.maskingInfo?.masking ?? null,
      primaryPurpose: p.designModule?.designInfo?.primaryPurpose ?? null,
    },
    conditions: {
      raw: rawConditions,
      tags: tagConditions(rawConditions, ConditionTag.options),
      mesh: uniqSorted((s.derivedSection?.conditionBrowseModule?.meshes ?? []).map((m) => m.term)),
    },
    interventions,
    interventionTypes: uniqSorted(interventions.map((i) => i.type)),
    sponsor: { name: sponsor?.name.trim() ?? "Unknown sponsor", class: sponsor?.class ?? "UNKNOWN" },
    collaborators: (p.sponsorCollaboratorsModule?.collaborators ?? []).map((c) => ({
      name: c.name.trim(),
      class: c.class ?? "UNKNOWN",
    })),
    eligibility: {
      minAge: p.eligibilityModule?.minimumAge ?? null,
      maxAge: p.eligibilityModule?.maximumAge ?? null,
      sex: p.eligibilityModule?.sex ?? null,
      healthyVolunteers: p.eligibilityModule?.healthyVolunteers ?? null,
      criteria: cleanText(p.eligibilityModule?.eligibilityCriteria),
    },
    summary: cleanText(p.descriptionModule?.briefSummary),
    description,
    locations,
    countries: uniqSorted(locations.flatMap((l) => (l.country ? [l.country] : []))),
    hasResults: s.hasResults ?? false,
    flags,
    curation: { note: null, overriddenFields: [] },
    source: {
      registry: "clinicaltrials.gov",
      url: `https://clinicaltrials.gov/study/${id}`,
      rawSha256: sha256(rawCanonical),
    },
  };

  const out = Trial.safeParse(candidate);
  if (!out.success) return { ok: false, id, stage: "normalized", errors: formatIssues(out.error.issues) };
  return { ok: true, trial: out.data, rawCanonical };
}

function guessId(raw: unknown): string | null {
  const id = (raw as { protocolSection?: { identificationModule?: { nctId?: unknown } } })?.protocolSection
    ?.identificationModule?.nctId;
  return typeof id === "string" ? id : null;
}

function formatIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string[] {
  return issues.slice(0, 10).map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`);
}
