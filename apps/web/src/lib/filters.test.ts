import type { TrialSummary } from "@gte/shared";
import { describe, expect, it } from "vitest";
import {
  applyFilters,
  computeView,
  EMPTY_FILTERS,
  type Filters,
  facetCounts,
  filterOptions,
  filtersFromQuery,
  filtersToQuery,
  indexTrials,
  matchesQuery,
  matrixCounts,
  searchText,
} from "./filters.ts";
import { STATUS_GROUP_ORDER } from "./labels.ts";

let n = 0;
function trial(over: Partial<TrialSummary> = {}): TrialSummary {
  n++;
  return {
    id: `NCT${String(n).padStart(8, "0")}`,
    acronym: null,
    title: `Trial ${n}`,
    status: "RECRUITING",
    statusGroup: "open",
    lastKnownStatus: null,
    phases: ["PHASE2"],
    phaseGroup: "2",
    interventionTypes: ["DRUG"],
    hasResults: false,
    flags: [],
    countries: ["United States"],
    sponsor: "Sponsor",
    sponsorClass: "OTHER",
    conditionTags: ["recurrent", "glioblastoma"],
    interventionNames: ["Temozolomide"],
    start: { date: "2024-01-01", precision: "day", kind: "actual" },
    primaryCompletion: null,
    lastUpdated: "2026-01-01",
    enrollment: { count: 10, kind: "estimated" },
    locationCount: 1,
    ...over,
  };
}

const trials = [
  trial({ title: "CAR-T for GBM", interventionTypes: ["BIOLOGICAL"], interventionNames: ["B7-H3 CAR-T"] }),
  trial({ statusGroup: "finished", status: "COMPLETED", phaseGroup: "1", phases: ["PHASE1"] }),
  trial({
    statusGroup: "unverified",
    status: "UNKNOWN",
    countries: ["China"],
    conditionTags: ["idh_wildtype"],
  }),
  trial({
    interventionTypes: ["DRUG", "RADIATION"],
    conditionTags: ["idh_wildtype", "mgmt_unmethylated"],
    enrollment: { count: null, kind: null },
  }),
  trial({
    hasResults: true,
    phaseGroup: "1",
    phases: ["PHASE1"],
    enrollment: { count: 500, kind: "actual" },
  }),
];
const items = indexTrials(trials);
const f = (over: Partial<Filters>): Filters => ({ ...EMPTY_FILTERS, ...over });

describe("search", () => {
  it("matches every word as a prefix, case- and accent-insensitive", () => {
    const text = searchText(trials[0]!);
    expect(matchesQuery(text, "car-t")).toBe(true);
    expect(matchesQuery(text, "B7 GBM")).toBe(true);
    expect(matchesQuery(text, "gbm temozolomide")).toBe(false); // AND, not OR
    expect(matchesQuery("temozolomide", "Témo")).toBe(true);
    expect(matchesQuery("temozolomide", "zolo")).toBe(false); // prefix, not substring
  });

  it("finds trials by NCT id", () => {
    expect(applyFilters(items, f({ q: trials[2]!.id.toLowerCase() })).map((t) => t.id)).toEqual([
      trials[2]!.id,
    ]);
  });
});

describe("filters", () => {
  it("ORs within a facet and ANDs across facets", () => {
    const ids = (x: Filters) =>
      applyFilters(items, x)
        .map((t) => t.id)
        .sort();
    expect(ids(f({ intervention: ["BIOLOGICAL", "RADIATION"] }))).toEqual(
      [trials[0]!.id, trials[3]!.id].sort(),
    );
    expect(ids(f({ intervention: ["DRUG"], phase: ["1"] }))).toEqual([trials[1]!.id, trials[4]!.id].sort());
  });

  it("narrows with multiple biomarker tags (AND)", () => {
    expect(applyFilters(items, f({ tags: ["idh_wildtype", "mgmt_unmethylated"] })).map((t) => t.id)).toEqual([
      trials[3]!.id,
    ]);
  });

  it("sorts missing enrollment last rather than as zero", () => {
    expect(applyFilters(items, f({ sort: "enrollment" })).at(-1)?.id).toBe(trials[3]!.id);
  });

  it("puts open trials first by default", () => {
    expect(applyFilters(items, EMPTY_FILTERS)[0]?.statusGroup).toBe("open");
  });
});

describe("consistency between chart, facets and list", () => {
  it("every matrix cell count equals the length of the list you get by clicking it", () => {
    const base = f({ intervention: ["DRUG"] });
    for (const [key, count] of matrixCounts(items, base)) {
      const [status, phase] = key.split("|") as [Filters["status"][number], Filters["phase"][number]];
      expect(applyFilters(items, { ...base, status: [status], phase: [phase] })).toHaveLength(count);
    }
  });

  it("facet counts ignore their own facet but respect the others", () => {
    const counts = facetCounts(
      items,
      f({ intervention: ["BIOLOGICAL"], status: ["open"] }),
      "intervention",
      (t) => t.interventionTypes,
    );
    // DRUG isn't selected, but its count still shows how many OPEN trials use drugs.
    expect(counts.get("DRUG")).toBe(
      applyFilters(items, f({ intervention: ["DRUG"], status: ["open"] })).length,
    );
  });
});

describe("computeView (server seed and browser use the same function)", () => {
  it.each([
    f({}),
    f({ q: "car", status: ["open"] }),
    f({ intervention: ["DRUG"], tags: ["idh_wildtype"] }),
    f({ status: ["open", "finished"], phase: ["1"], hasResults: true }),
    f({ country: "China", sort: "enrollment" }),
  ])("single pass agrees with the individual functions (%o)", (filters) => {
    const view = computeView(items, filters);
    expect(view.results).toEqual(applyFilters(items, filters));
    expect(view.count).toBe(view.results.length);
    expect(view.matrix).toEqual(matrixCounts(items, filters));
    expect(view.facets).toEqual({
      status: facetCounts(items, filters, "status", (t) => [t.statusGroup]),
      phase: facetCounts(items, filters, "phase", (t) => [t.phaseGroup]),
      intervention: facetCounts(items, filters, "intervention", (t) => t.interventionTypes),
      tags: facetCounts(items, filters, "tags", (t) => t.conditionTags),
      country: facetCounts(items, filters, "country", (t) => t.countries),
    });
  });

  it("gives the same answer for equal filters built separately (query-word cache is per object)", () => {
    expect(computeView(items, f({ q: "temo" })).count).toBe(computeView(items, f({ q: "temo" })).count);
    expect(computeView(items, f({ q: "temo" })).count).not.toBe(computeView(items, f({ q: "car" })).count);
  });
});

describe("filterOptions", () => {
  it("offers only values present in the data, in display order", () => {
    const o = filterOptions(trials);
    const present = new Set(["open", "unverified", "finished"]);
    expect(o.status).toEqual(STATUS_GROUP_ORDER.filter((s) => present.has(s)));
    expect(o.intervention).not.toContain("DEVICE");
    expect(o.tags).toContain("idh_wildtype");
    expect(o.tags).not.toContain("recurrent"); // not a filterable tag: every trial has it
  });

  it("orders countries by number of trials", () => {
    expect(filterOptions(trials).countries).toEqual(["United States", "China"]);
  });
});

describe("URL state", () => {
  const allowed = {
    status: ["open", "finished", "unverified"],
    phase: ["1", "2"],
    intervention: ["DRUG", "BIOLOGICAL", "RADIATION"],
    tags: ["idh_wildtype"],
    sort: ["open_first", "updated", "start", "enrollment"],
  };

  it("round-trips filters through the query string", () => {
    const original = f({
      q: "car t",
      status: ["open"],
      phase: ["2"],
      tags: ["idh_wildtype"],
      hasResults: true,
      sort: "start",
    });
    expect(filtersFromQuery(filtersToQuery(original), allowed)).toEqual(original);
  });

  it("drops unknown values from untrusted URLs instead of passing them through", () => {
    const parsed = filtersFromQuery("?status=open,<script>&phase=99&sort=drop_table&type=DRUG", allowed);
    expect(parsed).toMatchObject({ status: ["open"], phase: [], sort: "open_first", intervention: ["DRUG"] });
  });

  it("omits defaults so clean URLs stay clean", () => {
    expect(filtersToQuery(EMPTY_FILTERS)).toBe("");
  });
});
