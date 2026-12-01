import { describe, expect, it } from "vitest";
import { tagCondition } from "./conditions.ts";

// Every row is a real condition string from the dataset (fixtures/ctgov/studies.json).
const CASES: [string, string[]][] = [
  ["Recurrent Glioblastoma", ["recurrent", "glioblastoma"]],
  ["Recurrent Glioblastoma, IDH-Wildtype", ["recurrent", "glioblastoma", "idh_wildtype"]],
  ["Glioblastoma IDH (Isocitrate Dehydrogenase) Wildtype", ["glioblastoma", "idh_wildtype"]],
  ["Grade 3 Isocitrate Dehydrogenase (IDH) Wildtype Astrocytoma", ["other_glioma", "idh_wildtype"]],
  ["Recurrent Astrocytoma, IDH-Mutant, Grade 4", ["recurrent", "astrocytoma_grade_4", "idh_mutant"]],
  ["Recurrent Astrocytoma, IDH-Mutant, Grade 3", ["recurrent", "other_glioma", "idh_mutant"]],
  ["IDH1 Mutation", ["idh_mutant"]],
  ["Grade IV Astrocytoma", ["astrocytoma_grade_4"]],
  ["Recurrent Gliosarcoma", ["recurrent", "gliosarcoma"]],
  ["Recurrent Glioblastoma Multiforme(GBM)", ["recurrent", "glioblastoma"]],
  ["Recurrent GBM", ["recurrent", "glioblastoma"]],
  ["Recurring Glioblastoma", ["recurrent", "glioblastoma"]],
  ["Refractory Glioblastoma", ["recurrent", "glioblastoma"]],
  ["Progressive Glioblastoma", ["progressive", "glioblastoma"]],
  ["Newly Diagnosed and Recurrent Glioblastoma", ["recurrent", "newly_diagnosed", "glioblastoma"]],
  [
    "Newly Diagnosed MGMT Unmethylated Glioblastoma",
    ["newly_diagnosed", "glioblastoma", "mgmt_unmethylated"],
  ],
  ["Recurrent MGMT-Methylated Glioblastoma", ["recurrent", "glioblastoma", "mgmt_methylated"]],
  ["MGMT-Unmethylated Glioblastoma", ["glioblastoma", "mgmt_unmethylated"]],
  ["Recurrent Glioblastoma With EGFR Mutation", ["recurrent", "glioblastoma", "egfr_altered"]],
  // Conservative: grade-4 glioma is NOT assumed to be glioblastoma (WHO 2021: could be IDH-mutant astrocytoma).
  ["Recurrent WHO Grade 4 Glioma", ["recurrent", "other_glioma"]],
  ["Recurrent High-grade Glioma", ["recurrent", "other_glioma"]],
  ["Glial Cell Tumors", ["other_glioma"]],
  // Multi-cancer ("basket") trials.
  ["Metastatic Breast Cancer", ["other_cancer"]],
  ["Castration-resistant Prostate Cancer", ["other_cancer"]],
  ["Melanoma Recurrent", ["recurrent", "other_cancer"]],
  // Not conditions at all — sponsors put drugs, cell types and even phases here. No tags; raw text is kept.
  ["Phase 1", []],
  ["NK Cell", []],
  ["Poly ADP Ribose Polymerase (PARP) Inhibitor", []],
  ["Brain Tumor", []],
];

describe("tagCondition", () => {
  it.each(CASES)("%s → %j", (input, expected) => {
    expect(tagCondition(input).sort()).toEqual([...expected].sort());
  });

  it("does not read 'unmethylated' as 'methylated'", () => {
    expect(tagCondition("MGMT-Unmethylated Glioblastoma")).not.toContain("mgmt_methylated");
  });
});
