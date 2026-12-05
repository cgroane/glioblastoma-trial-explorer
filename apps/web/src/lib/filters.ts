import type { ConditionTag, InterventionType, PhaseGroup, StatusGroup, TrialSummary } from "@gte/shared";
import { FILTERABLE_TAGS, INTERVENTION, PHASE_GROUP_ORDER, STATUS_GROUP_ORDER } from "./labels.ts";

/**
 * Pure filtering, search, sorting and facet counting — no React, fully unit-tested (filters.test.ts).
 * The chart and the list both derive from these functions over the same index.json, which is what keeps
 * them consistent: a count in the chart is literally the length of the list you get by clicking it.
 */

export type SortKey = "open_first" | "updated" | "start" | "enrollment";

export interface Filters {
  q: string;
  status: StatusGroup[];
  phase: PhaseGroup[];
  intervention: InterventionType[];
  tags: ConditionTag[];
  country: string;
  hasResults: boolean;
  sort: SortKey;
}

export const EMPTY_FILTERS: Filters = {
  q: "",
  status: [],
  phase: [],
  intervention: [],
  tags: [],
  country: "",
  hasResults: false,
  sort: "open_first",
};

type Facet = "q" | "status" | "phase" | "intervention" | "tags" | "country" | "hasResults";

// ── Search ────────────────────────────────────────────────────────────────────────────────────────────────

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Everything a reader might type: id, title, acronym, sponsor, intervention names. Built once per trial. */
export function searchText(t: TrialSummary): string {
  return normalize([t.id, t.acronym ?? "", t.title, t.sponsor, ...t.interventionNames].join(" "));
}

const queryWords = (q: string) => normalize(q).split(" ").filter(Boolean);

/**
 * Every query word must appear (AND), as a word prefix ("temo" finds "temozolomide"). A linear scan: ~1 ms
 * per 10k trials. Beyond what one browser should download (≈10–20k trials), search moves server-side
 * (OpenSearch; see docs/aws-production-plan.md).
 */
export function matchesQuery(haystack: string, q: string | readonly string[]): boolean {
  const words = typeof q === "string" ? queryWords(q) : q;
  if (!words.length) return true;
  const padded = ` ${haystack}`;
  return words.every((w) => padded.includes(` ${w}`));
}

// One filter state is checked against every trial ~7 times per render (list + 5 facets + matrix). Normalize
// its query once, not 7 × N times. Filters objects are immutable React state, so identity is a safe key.
const wordsCache = new WeakMap<Filters, string[]>();
function wordsOf(f: Filters): string[] {
  const cached = wordsCache.get(f);
  if (cached) return cached;
  const words = queryWords(f.q);
  wordsCache.set(f, words);
  return words;
}

// ── Filtering ─────────────────────────────────────────────────────────────────────────────────────────────

export interface Indexed {
  trial: TrialSummary;
  text: string;
}

export const indexTrials = (trials: TrialSummary[]): Indexed[] =>
  trials.map((trial) => ({ trial, text: searchText(trial) }));

// Each facet is one bit, so "which filters does this trial fail?" is a single number.
const BIT: Record<Facet, number> = {
  q: 1,
  status: 2,
  phase: 4,
  intervention: 8,
  tags: 16,
  country: 32,
  hasResults: 64,
};
const maskOf = (facets: readonly Facet[]) => facets.reduce((m, k) => m | BIT[k], 0);

/**
 * THE predicate: which active filters does this trial fail? (0 = passes all.) Everything else — the list,
 * every facet count, the chart — is derived from this one function, which is what keeps them consistent.
 */
function failures(x: Indexed, f: Filters): number {
  const t = x.trial;
  let m = 0;
  if (!matchesQuery(x.text, wordsOf(f))) m |= BIT.q;
  if (f.status.length && !f.status.includes(t.statusGroup)) m |= BIT.status;
  if (f.phase.length && !f.phase.includes(t.phaseGroup)) m |= BIT.phase;
  // Within a facet: OR ("Drug or Device"). Across facets: AND.
  if (f.intervention.length && !f.intervention.some((i) => t.interventionTypes.includes(i)))
    m |= BIT.intervention;
  // Tags narrow (AND): "IDH-wildtype" + "MGMT unmethylated" means both.
  if (f.tags.length && !f.tags.every((tag) => t.conditionTags.includes(tag))) m |= BIT.tags;
  if (f.country && !t.countries.includes(f.country)) m |= BIT.country;
  if (f.hasResults && !t.hasResults) m |= BIT.hasResults;
  return m;
}

/** Does a trial pass every active filter, optionally ignoring some facets (for facet counts)? */
export function passes(x: Indexed, f: Filters, ignore: readonly Facet[] = []): boolean {
  return (failures(x, f) & ~maskOf(ignore)) === 0;
}

export function applyFilters(items: Indexed[], f: Filters): TrialSummary[] {
  return sortTrials(
    items.filter((x) => passes(x, f)).map((x) => x.trial),
    f.sort,
  );
}

// ── Sorting ───────────────────────────────────────────────────────────────────────────────────────────────

const statusRank = (t: TrialSummary) => STATUS_GROUP_ORDER.indexOf(t.statusGroup);
// Plain code-unit comparison, not localeCompare: every sorted string is an ISO date or an NCT id (ASCII),
// so the order is identical — and localeCompare is ~10× slower, which shows at 10k+ rows.
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const desc = (a: string | null | undefined, b: string | null | undefined) => cmpStr(b ?? "", a ?? "");

export function sortTrials(trials: TrialSummary[], sort: SortKey): TrialSummary[] {
  const byId = (a: TrialSummary, b: TrialSummary) => cmpStr(a.id, b.id); // stable tiebreak
  const cmp: Record<SortKey, (a: TrialSummary, b: TrialSummary) => number> = {
    open_first: (a, b) => statusRank(a) - statusRank(b) || desc(a.lastUpdated, b.lastUpdated) || byId(a, b),
    updated: (a, b) => desc(a.lastUpdated, b.lastUpdated) || byId(a, b),
    start: (a, b) => desc(a.start?.date, b.start?.date) || byId(a, b),
    // Missing enrollment sorts last rather than being treated as 0.
    enrollment: (a, b) => (b.enrollment.count ?? -1) - (a.enrollment.count ?? -1) || byId(a, b),
  };
  return [...trials].sort(cmp[sort]);
}

// ── Facet counts ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Count for each option of a facet = trials matching every OTHER active filter plus that option.
 * (Standard faceted search: selecting "Drug" doesn't zero out the "Device" count.)
 */
export function facetCounts<K extends string>(
  items: Indexed[],
  f: Filters,
  facet: Facet,
  valuesOf: (t: TrialSummary) => readonly K[],
): Map<K, number> {
  const counts = new Map<K, number>();
  for (const x of items) {
    if (!passes(x, f, [facet])) continue;
    for (const v of new Set(valuesOf(x.trial))) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

/** Status × phase grid for the chart: every filter EXCEPT status and phase, which the grid itself controls. */
export function matrixCounts(items: Indexed[], f: Filters): Map<MatrixKey, number> {
  const m = new Map<MatrixKey, number>();
  for (const x of items) {
    if (!passes(x, f, ["status", "phase"])) continue;
    const key = `${x.trial.statusGroup}|${x.trial.phaseGroup}` as const;
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  return m;
}

// ── The whole view in one pass ────────────────────────────────────────────────────────────────────────────

export type MatrixKey = `${StatusGroup}|${PhaseGroup}`;

/** Everything the explorer shows for one filter state. Computed by the server (seed) and the browser alike. */
export interface View {
  /** Matching trials, sorted. The server's seed carries only the first page of these. */
  results: TrialSummary[];
  /** How many trials match (= results.length, except in the truncated seed). */
  count: number;
  matrix: Map<MatrixKey, number>;
  facets: {
    status: Map<StatusGroup, number>;
    phase: Map<PhaseGroup, number>;
    intervention: Map<InterventionType, number>;
    tags: Map<ConditionTag, number>;
    country: Map<string, number>;
  };
}

/** Add 1 to each distinct value's count (values lists are short; avoids allocating a Set per trial). */
function bump<K>(counts: Map<K, number>, values: readonly K[]) {
  values.forEach((v, i) => {
    if (values.indexOf(v) === i) counts.set(v, (counts.get(v) ?? 0) + 1);
  });
}

/**
 * The list, all five facet counts and the chart in ONE pass over the data (instead of seven): each trial's
 * failure mask decides where it counts. Same results as the individual functions above (tested), ~3× faster
 * — it's what runs on every keystroke, so it's what has to stay fast at tens of thousands of trials.
 */
export function computeView(items: Indexed[], f: Filters): View {
  const matched: TrialSummary[] = [];
  const matrix = new Map<MatrixKey, number>();
  const facets: View["facets"] = {
    status: new Map(),
    phase: new Map(),
    intervention: new Map(),
    tags: new Map(),
    country: new Map(),
  };
  const ignoringGrid = ~(BIT.status | BIT.phase);
  for (const x of items) {
    const m = failures(x, f);
    const t = x.trial;
    if (m === 0) matched.push(t);
    // A trial counts toward a facet when it passes every OTHER filter (standard faceted search).
    if ((m & ~BIT.status) === 0) bump(facets.status, [t.statusGroup]);
    if ((m & ~BIT.phase) === 0) bump(facets.phase, [t.phaseGroup]);
    if ((m & ~BIT.intervention) === 0) bump(facets.intervention, t.interventionTypes);
    if ((m & ~BIT.tags) === 0) bump(facets.tags, t.conditionTags);
    if ((m & ~BIT.country) === 0) bump(facets.country, t.countries);
    if ((m & ignoringGrid) === 0) bump(matrix, [`${t.statusGroup}|${t.phaseGroup}` as const]);
  }
  const results = sortTrials(matched, f.sort);
  return { results, count: results.length, matrix, facets };
}

/** The filter options worth offering: only values present in the data, in a stable order. */
export interface FilterOptions {
  status: StatusGroup[];
  phase: PhaseGroup[];
  intervention: InterventionType[];
  tags: ConditionTag[];
  /** By number of trials, most first. */
  countries: string[];
}

export function filterOptions(trials: readonly TrialSummary[]): FilterOptions {
  const seen = {
    status: new Set<string>(),
    phase: new Set<string>(),
    intervention: new Set<string>(),
    tags: new Set<string>(),
  };
  const countries = new Map<string, number>();
  for (const t of trials) {
    seen.status.add(t.statusGroup);
    seen.phase.add(t.phaseGroup);
    for (const i of t.interventionTypes) seen.intervention.add(i);
    for (const tag of t.conditionTags) seen.tags.add(tag);
    for (const c of t.countries) countries.set(c, (countries.get(c) ?? 0) + 1);
  }
  return {
    status: STATUS_GROUP_ORDER.filter((s) => seen.status.has(s)),
    phase: PHASE_GROUP_ORDER.filter((p) => seen.phase.has(p)),
    intervention: (Object.keys(INTERVENTION) as InterventionType[]).filter((i) => seen.intervention.has(i)),
    tags: FILTERABLE_TAGS.map((t) => t.tag).filter((tag) => seen.tags.has(tag)),
    countries: [...countries.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) // names, once per build: locale order is right here
      .map(([c]) => c),
  };
}

export function activeFilterCount(f: Filters): number {
  return (
    (f.q.trim() ? 1 : 0) +
    f.status.length +
    f.phase.length +
    f.intervention.length +
    f.tags.length +
    (f.country ? 1 : 0) +
    (f.hasResults ? 1 : 0)
  );
}

// ── URL state (shareable, back-button friendly) ───────────────────────────────────────────────────────────

const LIST_KEYS = { status: "status", phase: "phase", intervention: "type", tags: "tag" } as const;

export function filtersToQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  for (const [field, key] of Object.entries(LIST_KEYS) as [keyof typeof LIST_KEYS, string][]) {
    if (f[field].length) p.set(key, f[field].join(","));
  }
  if (f.country) p.set("country", f.country);
  if (f.hasResults) p.set("results", "1");
  if (f.sort !== EMPTY_FILTERS.sort) p.set("sort", f.sort);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Parse untrusted URL input: unknown values are dropped, never passed through. */
export function filtersFromQuery(
  search: string,
  allowed: {
    status: readonly string[];
    phase: readonly string[];
    intervention: readonly string[];
    tags: readonly string[];
    sort: readonly string[];
  },
): Filters {
  const p = new URLSearchParams(search);
  const list = <T extends string>(key: string, ok: readonly string[]) =>
    (p.get(key) ?? "").split(",").filter((v) => ok.includes(v)) as T[];
  const sort = p.get("sort") ?? "";
  return {
    q: (p.get("q") ?? "").slice(0, 200),
    status: list<StatusGroup>(LIST_KEYS.status, allowed.status),
    phase: list<PhaseGroup>(LIST_KEYS.phase, allowed.phase),
    intervention: list<InterventionType>(LIST_KEYS.intervention, allowed.intervention),
    tags: list<ConditionTag>(LIST_KEYS.tags, allowed.tags),
    country: (p.get("country") ?? "").slice(0, 100),
    hasResults: p.get("results") === "1",
    sort: (allowed.sort.includes(sort) ? sort : EMPTY_FILTERS.sort) as SortKey,
  };
}
