import { z } from "zod";

/**
 * Plain-language glossary. Human-authored content lives in git (reviewed in PRs, versioned, validated in CI),
 * not in DynamoDB — the database holds machine-ingested data. Published with each snapshot as glossary.json.
 *
 * `aliases` are the phrasings the UI matches in text/labels to attach a definition (case-insensitive).
 */
export const GlossaryCategory = z.enum(["phase", "status", "design", "dates", "disease", "biomarker"]);

export const GlossaryTerm = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  term: z.string(),
  category: GlossaryCategory,
  /** One sentence, shown in tooltips. */
  short: z.string().max(200),
  /** Optional extra context for the glossary page. */
  long: z.string().optional(),
  aliases: z.array(z.string()),
});
export type GlossaryTerm = z.infer<typeof GlossaryTerm>;

export const Glossary = z.array(GlossaryTerm).superRefine((terms, ctx) => {
  const seen = new Set<string>();
  for (const t of terms) {
    if (seen.has(t.slug)) ctx.addIssue({ code: "custom", message: `duplicate slug ${t.slug}` });
    seen.add(t.slug);
  }
});
export type Glossary = z.infer<typeof Glossary>;

export const GLOSSARY: Glossary = [
  // ── Phases ────────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "early-phase-1",
    term: "Early Phase 1",
    category: "phase",
    short:
      "A very small first-in-human study using tiny doses to see how a treatment behaves in the body, before standard Phase 1.",
    long: "Sometimes called Phase 0. Usually not designed to treat the disease; it checks things like whether a drug reaches the tumor.",
    aliases: ["early phase 1", "phase 0", "early_phase1"],
  },
  {
    slug: "phase-1",
    term: "Phase 1",
    category: "phase",
    short: "The first stage of testing in people, focused on safety and finding the right dose.",
    long: "Usually small (often tens of participants). In cancer research, participants are typically patients rather than healthy volunteers.",
    aliases: ["phase 1", "phase i", "phase1"],
  },
  {
    slug: "phase-1-2",
    term: "Phase 1/2",
    category: "phase",
    short:
      "A combined design that first finds a safe dose, then continues to test whether the treatment works.",
    aliases: ["phase 1/2", "phase 1/phase 2", "phase i/ii"],
  },
  {
    slug: "phase-2",
    term: "Phase 2",
    category: "phase",
    short: "Tests whether a treatment shows signs of working, while continuing to monitor safety.",
    long: "Usually larger than Phase 1 (up to a few hundred participants). Many treatments stop here.",
    aliases: ["phase 2", "phase ii", "phase2"],
  },
  {
    slug: "phase-3",
    term: "Phase 3",
    category: "phase",
    short: "Compares a new treatment with the current standard in a large group, often to support approval.",
    aliases: ["phase 3", "phase iii", "phase3", "phase 2/3"],
  },
  {
    slug: "phase-na",
    term: "Phase: not applicable",
    category: "phase",
    short:
      "The study doesn't use drug-development phases — common for device, surgical, imaging or behavioral studies.",
    aliases: ["not applicable", "phase na", "n/a"],
  },

  // ── Statuses ──────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "recruiting",
    term: "Recruiting",
    category: "status",
    short: "The study is currently enrolling participants.",
    aliases: ["recruiting"],
  },
  {
    slug: "not-yet-recruiting",
    term: "Not yet recruiting",
    category: "status",
    short: "The study is approved and listed but hasn't started enrolling.",
    aliases: ["not yet recruiting"],
  },
  {
    slug: "enrolling-by-invitation",
    term: "Enrolling by invitation",
    category: "status",
    short:
      "Participants are chosen by the study team (for example, from a previous study); it isn't open to the public.",
    aliases: ["enrolling by invitation"],
  },
  {
    slug: "active-not-recruiting",
    term: "Active, not recruiting",
    category: "status",
    short:
      "The study is still running — participants are being treated or followed — but it isn't enrolling anyone new.",
    aliases: ["active, not recruiting", "active not recruiting"],
  },
  {
    slug: "completed",
    term: "Completed",
    category: "status",
    short: "The study ended as planned.",
    aliases: ["completed"],
  },
  {
    slug: "terminated",
    term: "Terminated",
    category: "status",
    short: "The study stopped early after enrolling participants. A reason is often given.",
    long: "Stopping early isn't always about safety — funding, slow enrollment and business decisions are common reasons.",
    aliases: ["terminated"],
  },
  {
    slug: "withdrawn",
    term: "Withdrawn",
    category: "status",
    short: "The study stopped before enrolling its first participant.",
    aliases: ["withdrawn"],
  },
  {
    slug: "suspended",
    term: "Suspended",
    category: "status",
    short: "The study has paused temporarily and may resume.",
    aliases: ["suspended"],
  },
  {
    slug: "unknown-status",
    term: "Unknown status (unverified)",
    category: "status",
    short:
      "The study passed its expected completion date and its status hasn't been confirmed in over two years. Treat details as possibly out of date.",
    aliases: ["unknown", "unknown status", "unverified"],
  },

  // ── Design ────────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "interventional",
    term: "Interventional study",
    category: "design",
    short:
      "Participants receive a specific treatment or procedure according to the study plan (a clinical trial).",
    aliases: ["interventional"],
  },
  {
    slug: "randomized",
    term: "Randomized",
    category: "design",
    short:
      "Participants are assigned to groups by chance, which makes comparisons between treatments fairer.",
    aliases: ["randomized", "non-randomized", "non_randomized"],
  },
  {
    slug: "masking",
    term: "Masking (blinding)",
    category: "design",
    short:
      "Whether participants or researchers know which treatment each person gets. 'Open label' means everyone knows.",
    aliases: ["masking", "blinding", "open label", "open-label", "double blind", "single blind"],
  },
  {
    slug: "enrollment",
    term: "Enrollment",
    category: "design",
    short: "How many people take part. 'Estimated' is the target; 'actual' is how many really enrolled.",
    aliases: ["enrollment"],
  },
  {
    slug: "eligibility",
    term: "Eligibility criteria",
    category: "design",
    short: "The rules for who can join (inclusion) and who can't (exclusion).",
    aliases: ["eligibility", "inclusion criteria", "exclusion criteria"],
  },
  {
    slug: "sponsor",
    term: "Sponsor",
    category: "design",
    short:
      "The organization responsible for the study. Collaborators are other organizations that help run or fund it.",
    aliases: ["sponsor", "lead sponsor", "collaborator"],
  },

  // ── Dates ─────────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "primary-completion",
    term: "Primary completion date",
    category: "dates",
    short:
      "When the last participant is assessed for the study's main question — often earlier than the full completion date.",
    aliases: ["primary completion"],
  },
  {
    slug: "estimated-date",
    term: "Estimated date",
    category: "dates",
    short: "A planned date the sponsor expects, not a confirmed one. It may change.",
    aliases: ["estimated"],
  },

  // ── Disease ───────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "glioblastoma",
    term: "Glioblastoma (GBM)",
    category: "disease",
    short:
      "A fast-growing brain tumor; the most common malignant primary brain tumor in adults (WHO grade 4).",
    aliases: ["glioblastoma", "gbm", "glioblastoma multiforme"],
  },
  {
    slug: "recurrent",
    term: "Recurrent",
    category: "disease",
    short:
      "The tumor has come back after initial treatment. 'Progressive' means it is growing despite treatment.",
    aliases: ["recurrent", "progressive", "relapsed", "refractory"],
  },
  {
    slug: "gliosarcoma",
    term: "Gliosarcoma",
    category: "disease",
    short: "A rare variant of glioblastoma containing both glial and sarcoma-like tissue.",
    aliases: ["gliosarcoma"],
  },
  {
    slug: "astrocytoma-grade-4",
    term: "Astrocytoma, IDH-mutant, grade 4",
    category: "disease",
    short:
      "A grade 4 brain tumor with an IDH mutation. It was once called 'IDH-mutant glioblastoma' but is now classified separately.",
    aliases: ["astrocytoma, idh-mutant, grade 4", "grade 4 astrocytoma", "grade iv astrocytoma"],
  },

  // ── Biomarkers ────────────────────────────────────────────────────────────────────────────────────────
  {
    slug: "idh",
    term: "IDH status",
    category: "biomarker",
    short:
      "Whether the tumor has a mutation in an IDH gene. Glioblastoma is IDH-wildtype (no mutation) by current definitions.",
    aliases: ["idh", "idh-wildtype", "idh wildtype", "idh-mutant", "idh mutant"],
  },
  {
    slug: "mgmt",
    term: "MGMT methylation",
    category: "biomarker",
    short:
      "A tumor marker. When the MGMT gene is 'methylated' (switched off), the chemotherapy temozolomide tends to work better.",
    aliases: ["mgmt", "mgmt methylated", "mgmt unmethylated"],
  },
  {
    slug: "egfr",
    term: "EGFR",
    category: "biomarker",
    short:
      "A growth-signal gene often amplified or altered in glioblastoma (e.g. EGFRvIII); a target of some therapies.",
    aliases: ["egfr", "egfrviii"],
  },
];
