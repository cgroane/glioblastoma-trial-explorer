import type { ConditionTag } from "@gte/shared";

/**
 * Free-text condition → canonical tags. Rules are ordered, case-insensitive, and applied to each condition
 * string independently; a trial's tags are the union. Deliberately conservative: we tag what the text says,
 * we don't infer diagnoses (e.g. "WHO Grade 4 Glioma" is NOT tagged glioblastoma — under WHO 2021 that
 * could also be an IDH-mutant astrocytoma).
 *
 * Every rule is pinned by a test using real strings from the dataset (conditions.test.ts).
 */

type Rule = { tag: ConditionTag; test: RegExp };

const SETTING: Rule[] = [
  { tag: "recurrent", test: /\brecurr|\brelaps|\brefractory\b|\brgbm\b/i },
  { tag: "progressive", test: /\bprogressive\b/i },
  { tag: "newly_diagnosed", test: /\bnewly[\s-]*diagnosed\b/i },
];

// Order matters: the specific diseases are checked first; "other_glioma" only applies if none matched.
const SPECIFIC_DISEASE: Rule[] = [
  { tag: "gliosarcoma", test: /\bgliosarcoma/i },
  { tag: "glioblastoma", test: /glioblastoma|\bgbm\b/i },
  {
    tag: "astrocytoma_grade_4",
    test: /astrocytoma\b.*\bgrade\s*(4|iv)\b|\bgrade\s*(4|iv)\s+astrocytoma/i,
  },
];
const OTHER_GLIOMA = /glioma|astrocyt|oligodendroglioma|\bglial\b/i;

const BIOMARKER: Rule[] = [
  { tag: "idh_wildtype", test: /(\bidh\d?\b|isocitrate dehydrogenase)[^,;]*?wild[\s-]*type/i },
  { tag: "idh_mutant", test: /(\bidh\d?\b|isocitrate dehydrogenase)[\s-]*(\(idh\))?[\s-]*mut/i },
  { tag: "mgmt_unmethylated", test: /\bmgmt[\s-]*unmethylated/i },
  { tag: "mgmt_methylated", test: /\bmgmt[\s-]*methylated/i },
  { tag: "egfr_altered", test: /\begfr/i },
];

const OTHER_CANCER = /\b(breast|prostat\w*|melanoma)\b/i;

export function tagCondition(condition: string): ConditionTag[] {
  const tags: ConditionTag[] = [];
  for (const r of SETTING) if (r.test.test(condition)) tags.push(r.tag);

  const specific = SPECIFIC_DISEASE.filter((r) => r.test.test(condition)).map((r) => r.tag);
  if (specific.length) tags.push(...specific);
  else if (OTHER_GLIOMA.test(condition)) tags.push("other_glioma");

  for (const r of BIOMARKER) if (r.test.test(condition)) tags.push(r.tag);
  if (OTHER_CANCER.test(condition)) tags.push("other_cancer");
  return tags;
}

/** Union of tags across all of a trial's conditions, in stable (enum) order. */
export function tagConditions(conditions: readonly string[], order: readonly ConditionTag[]): ConditionTag[] {
  const found = new Set(conditions.flatMap(tagCondition));
  return order.filter((t) => found.has(t));
}
