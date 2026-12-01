import type { PartialDate, Phase, PhaseGroup } from "@gte/shared";

/** Upstream date struct → PartialDate, keeping precision and actual/estimated. Invalid shapes → null. */
export function toPartialDate(
  s: { date: string; type?: "ACTUAL" | "ESTIMATED" | undefined } | undefined,
): PartialDate | null {
  if (!s) return null;
  const precision = /^\d{4}-\d{2}-\d{2}$/.test(s.date)
    ? "day"
    : /^\d{4}-\d{2}$/.test(s.date)
      ? "month"
      : null;
  if (!precision) return null;
  // Upstream omits `type` on some historical dates; absence of "ESTIMATED" means it was recorded as fact.
  return { date: s.date, precision, kind: s.type === "ESTIMATED" ? "estimated" : "actual" };
}

const PHASE_ORDER: Phase[] = ["EARLY_PHASE1", "PHASE1", "PHASE2", "PHASE3", "PHASE4", "NA"];

/** Phases deduped and in clinical order (upstream order isn't guaranteed). */
export function normalizePhases(phases: readonly Phase[] | undefined): Phase[] {
  const set = new Set(phases ?? []);
  return PHASE_ORDER.filter((p) => set.has(p));
}

/**
 * One chart bucket per trial. Combined designs keep their own bucket ("1_2") so they're neither
 * double-counted nor silently folded into one phase.
 */
export function phaseGroupOf(phases: readonly Phase[]): PhaseGroup {
  const key = phases.join("|");
  switch (key) {
    case "":
      return "unspecified";
    case "NA":
      return "not_applicable";
    case "EARLY_PHASE1":
      return "early_1";
    case "PHASE1":
      return "1";
    case "PHASE1|PHASE2":
      return "1_2";
    case "PHASE2":
      return "2";
    case "PHASE2|PHASE3":
      return "2_3";
    case "PHASE3":
      return "3";
    case "PHASE4":
      return "4";
    default:
      // Any other combination (none exist today) is reported by its earliest phase rather than guessed at.
      return phases.includes("EARLY_PHASE1") ? "early_1" : phases.includes("PHASE1") ? "1" : "unspecified";
  }
}

/** Trim, collapse whitespace, and map empty strings to null — upstream uses both "" and absence for "none". */
export function cleanText(s: string | undefined | null): string | null {
  if (s == null) return null;
  const t = s.replace(/\r\n/g, "\n").trim();
  return t.length ? t : null;
}

export function uniqSorted<T extends string>(xs: Iterable<T>): T[] {
  return [...new Set(xs)].sort();
}
