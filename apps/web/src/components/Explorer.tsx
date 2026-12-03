"use client";

// Type-only: importing a runtime value from @gte/shared here would pull Zod and every schema into the
// browser bundle (measured: +32 KB gzip, 175 → 207 KB). Client code gets its option lists from lib/labels instead.
import type { ConditionTag, InterventionType, PhaseGroup, SnapshotIndex, StatusGroup } from "@gte/shared";
import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import {
  activeFilterCount,
  computeView,
  EMPTY_FILTERS,
  type FilterOptions,
  type Filters,
  filtersFromQuery,
  filtersToQuery,
  type Indexed,
  indexTrials,
  type SortKey,
  type View,
} from "@/lib/filters";
import { FILTERABLE_TAGS, INTERVENTION, PHASE_GROUP, STATUS_GROUP } from "@/lib/labels";
import { CheckboxGroup } from "./FilterPanel";
import { PhaseStatusMatrix } from "./PhaseStatusMatrix";
import { StaticTrialList, VirtualTrialList } from "./TrialList";

const SORTS: { value: SortKey; label: string }[] = [
  { value: "open_first", label: "Open to enrollment first" },
  { value: "updated", label: "Recently updated" },
  { value: "start", label: "Newest start date" },
  { value: "enrollment", label: "Largest enrollment" },
];

/** What the server computes at build time, so the page is complete before any JavaScript runs. */
export interface ExplorerSeed {
  snapshotId: string;
  /** The snapshot's index.json — immutable, cached forever at the edge and in the browser. */
  indexUrl: string;
  total: number;
  options: FilterOptions;
  /** The unfiltered view: real chart and facet counts, but only the first page of `results`. */
  view: View;
}

const LOAD_TIMEOUT_MS = 15_000; // ~2 MB at 20k trials: seconds even on slow 3G-class connections

type Load = { state: "loading" } | { state: "ready"; items: Indexed[] } | { state: "error" };

/**
 * Load every trial's summary from the snapshot this page was built from (never "latest": the list must
 * match the detail pages it links to). Only shape and identity are checked here — the build already
 * validated this exact file with the shared schemas, and Zod stays out of the browser bundle.
 */
function useSnapshotIndex(url: string, snapshotId: string) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry trigger
  useEffect(() => {
    const abort = new AbortController();
    setLoad({ state: "loading" });
    // A stalled connection must end in the error state (with a retry button), not "Loading…" forever.
    fetch(url, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(LOAD_TIMEOUT_MS)]) })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Partial<SnapshotIndex>>;
      })
      .then((index) => {
        if (index.snapshotId !== snapshotId || !Array.isArray(index.trials))
          throw new Error(`Unexpected snapshot file (wanted ${snapshotId})`);
        setLoad({ state: "ready", items: indexTrials(index.trials) });
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return;
        console.error("Loading trials failed:", err);
        setLoad({ state: "error" });
      });
    return () => abort.abort();
  }, [url, snapshotId, attempt]);
  return [load, () => setAttempt((n) => n + 1)] as const;
}

/**
 * The explorer: chart + filters + list over ONE array (index.json). Every count on screen is computed from
 * the same `passes()` predicate, so the chart, the facet counts and the list can't disagree.
 *
 * Loading, built for tens of thousands of trials:
 *   1. Server render (build time): the chart, facet counts and the first page of trials — a complete,
 *      readable page with no JavaScript. The full dataset is NOT inlined into the HTML.
 *   2. After hydration the browser fetches index.json (preloaded in <head>, immutable, compressed) and
 *      takes over: filters, search and the full list.
 *   3. The list is virtualized (TrialList), so DOM size doesn't grow with the data.
 * Filters from the URL are applied once the data is there, then kept in the URL for sharing.
 */
export function Explorer({ seed }: { seed: ExplorerSeed }) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  // False until URL filters have been applied — prevents the URL writer from erasing a shared link's query
  // with the empty server-render state on first load.
  const [ready, setReady] = useState(false);
  const resultsId = useId();
  const filtersId = useId();
  const [load, retry] = useSnapshotIndex(seed.indexUrl, seed.snapshotId);
  const { options } = seed;

  // URL → state once on mount; state → URL on every change after that.
  useEffect(() => {
    const read = () => {
      setFilters(
        filtersFromQuery(window.location.search, {
          status: options.status,
          phase: options.phase,
          intervention: options.intervention,
          tags: options.tags,
          sort: SORTS.map((s) => s.value),
        }),
      );
      setReady(true); // batched with setFilters: the first "ready" render already has the URL's filters
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [options]);

  useEffect(() => {
    if (!ready) return;
    const next = `${window.location.pathname}${filtersToQuery(filters)}`;
    if (next !== `${window.location.pathname}${window.location.search}`)
      window.history.replaceState(null, "", next);
  }, [filters, ready]);

  // Typing stays responsive at any size: the input updates immediately, the recount renders when React has
  // time (and is skipped entirely for keystrokes superseded by the next one).
  const deferred = useDeferredValue(filters);
  const live = useMemo(
    () => (load.state === "ready" ? computeView(load.items, deferred) : null),
    [load, deferred],
  );
  const view = live ?? seed.view;
  // Until the data arrives, the seed only describes the unfiltered list. If the URL asked for filters,
  // say so rather than show counts for the wrong selection.
  const waiting = !live && filtersToQuery(filters) !== "";
  const busy = waiting || (live !== null && deferred !== filters);
  const counts = view.facets;
  const tagOptions = FILTERABLE_TAGS.filter(({ tag }) => options.tags.includes(tag));

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const active = activeFilterCount(filters);

  const chips: { label: string; clear: () => void }[] = [
    ...(filters.q.trim() ? [{ label: `“${filters.q.trim()}”`, clear: () => set("q", "") }] : []),
    ...filters.status.map((s) => ({
      label: STATUS_GROUP[s].label,
      clear: () =>
        set(
          "status",
          filters.status.filter((x) => x !== s),
        ),
    })),
    ...filters.phase.map((p) => ({
      label: PHASE_GROUP[p].label,
      clear: () =>
        set(
          "phase",
          filters.phase.filter((x) => x !== p),
        ),
    })),
    ...filters.intervention.map((i) => ({
      label: INTERVENTION[i].split(" (")[0] ?? i,
      clear: () =>
        set(
          "intervention",
          filters.intervention.filter((x) => x !== i),
        ),
    })),
    ...filters.tags.map((tag) => ({
      label: FILTERABLE_TAGS.find((t) => t.tag === tag)?.label ?? tag,
      clear: () =>
        set(
          "tags",
          filters.tags.filter((x) => x !== tag),
        ),
    })),
    ...(filters.country ? [{ label: filters.country, clear: () => set("country", "") }] : []),
    ...(filters.hasResults ? [{ label: "Results posted", clear: () => set("hasResults", false) }] : []),
  ];

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="matrix-heading"
        className="rounded-2xl border border-line bg-surface p-4 sm:p-6"
      >
        <h2 id="matrix-heading" className="text-lg font-semibold">
          Where these trials stand
        </h2>
        <p className="mt-1 max-w-prose text-sm text-ink-2">
          Each number counts trials by current status and phase; stronger color means more trials. Select a
          number to list those trials below{active > 0 ? " (counts reflect your other filters)" : ""}.
        </p>
        <div className={`mt-4 transition-opacity ${waiting ? "opacity-50" : ""}`} aria-busy={waiting}>
          <PhaseStatusMatrix
            counts={view.matrix}
            rows={options.status}
            cols={options.phase}
            selectedStatus={filters.status}
            selectedPhase={filters.phase}
            onSelect={(s, p) => {
              setFilters((f) => ({ ...f, status: s ? [s] : [], phase: p ? [p] : [] }));
              document.getElementById(resultsId)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          />
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-[17rem_1fr]">
        {/* ── Filters ─────────────────────────────────────────────────────────────────────────────── */}
        <aside aria-label="Filters">
          <button
            type="button"
            className="mb-3 w-full rounded-lg border border-line bg-surface px-4 py-2.5 text-left text-sm font-medium lg:hidden"
            aria-expanded={showFilters}
            aria-controls={filtersId}
            onClick={() => setShowFilters((v) => !v)}
          >
            {showFilters ? "Hide filters" : "Show filters"}
            {active > 0 && ` (${active} active)`}
          </button>

          <div
            id={filtersId}
            className={`${showFilters ? "block" : "hidden"} space-y-4 lg:sticky lg:top-4 lg:block`}
          >
            <div>
              <label htmlFor="q" className="text-sm font-semibold">
                Search
              </label>
              <input
                id="q"
                type="search"
                value={filters.q}
                onChange={(e) => set("q", e.target.value)}
                placeholder="Drug, sponsor, NCT ID…"
                className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm placeholder:text-ink-3"
              />
            </div>

            <CheckboxGroup
              legend="Status"
              options={options.status.map((s) => ({
                value: s,
                label: STATUS_GROUP[s].label,
                count: counts.status.get(s) ?? 0,
              }))}
              selected={filters.status}
              onChange={(v) => set("status", v as StatusGroup[])}
            />
            <CheckboxGroup
              legend="Phase"
              options={options.phase.map((p) => ({
                value: p,
                label: PHASE_GROUP[p].label,
                glossary: PHASE_GROUP[p].glossary || undefined,
                count: counts.phase.get(p) ?? 0,
              }))}
              selected={filters.phase}
              onChange={(v) => set("phase", v as PhaseGroup[])}
            />
            <CheckboxGroup
              legend="What's being tested"
              hint="Trials often test more than one kind of treatment."
              options={options.intervention.map((i) => ({
                value: i,
                label: INTERVENTION[i],
                count: counts.intervention.get(i) ?? 0,
              }))}
              selected={filters.intervention}
              onChange={(v) => set("intervention", v as InterventionType[])}
            />
            <CheckboxGroup
              legend="Disease & biomarkers"
              hint="From the conditions each sponsor lists. Selecting several narrows results."
              options={tagOptions.map((t) => ({
                value: t.tag,
                label: t.label,
                glossary: t.glossary,
                count: counts.tags.get(t.tag) ?? 0,
              }))}
              selected={filters.tags}
              onChange={(v) => set("tags", v as ConditionTag[])}
            />

            <div className="border-t border-line pt-4">
              <label htmlFor="country" className="text-sm font-semibold">
                Country with a site
              </label>
              <select
                id="country"
                value={filters.country}
                onChange={(e) => set("country", e.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
              >
                <option value="">Any country</option>
                {options.countries.map((c) => (
                  <option key={c} value={c}>
                    {c} ({counts.country.get(c) ?? 0})
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-center gap-2 border-t border-line pt-4 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--accent)]"
                checked={filters.hasResults}
                onChange={(e) => set("hasResults", e.target.checked)}
              />
              Only trials with posted results
            </label>
          </div>
        </aside>

        {/* ── Results ─────────────────────────────────────────────────────────────────────────────── */}
        <section
          id={resultsId}
          aria-labelledby="results-heading"
          aria-busy={busy}
          className="min-w-0 scroll-mt-4"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="results-heading" className="text-lg font-semibold">
                Trials
              </h2>
              <p className="text-sm text-ink-2" aria-live="polite" aria-atomic="true">
                {waiting ? (
                  "Loading trials…"
                ) : (
                  <>
                    Showing <strong className="text-ink">{view.count.toLocaleString("en-US")}</strong> of{" "}
                    {seed.total.toLocaleString("en-US")} trials
                  </>
                )}
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-ink-2">Sort by</span>
              <select
                value={filters.sort}
                onChange={(e) => set("sort", e.target.value as SortKey)}
                className="rounded-lg border border-line bg-surface px-3 py-2 text-sm"
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {chips.length > 0 && (
            <ul className="mt-3 flex flex-wrap items-center gap-2" aria-label="Active filters">
              {chips.map((c) => (
                <li key={c.label}>
                  <button
                    type="button"
                    onClick={c.clear}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1 text-sm hover:border-ink-3"
                    aria-label={`Remove filter: ${c.label}`}
                  >
                    {c.label} <span aria-hidden="true">✕</span>
                  </button>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}
                  className="px-2 py-1 text-sm text-accent underline"
                >
                  Clear all
                </button>
              </li>
            </ul>
          )}

          {load.state === "error" && (
            <div role="alert" className="mt-4 rounded-xl border border-line bg-surface-2 p-4 text-sm">
              <p className="font-medium">Couldn&apos;t load the full trial list.</p>
              <p className="mt-1 text-ink-2">
                Filters and search need it. The first {seed.view.results.length} trials are shown below, and
                every trial has its own page.
              </p>
              <button
                type="button"
                onClick={retry}
                className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink"
              >
                Try again
              </button>
            </div>
          )}

          {live === null ? (
            // Before the data arrives (or without JavaScript): the server-rendered first page.
            <>
              <StaticTrialList trials={waiting ? [] : seed.view.results} />
              {!waiting && seed.total > seed.view.results.length && (
                <p className="mt-4 text-center text-sm text-ink-3">
                  {load.state === "loading" ? (
                    <>
                      Loading the other {(seed.total - seed.view.results.length).toLocaleString("en-US")}{" "}
                      trials…
                    </>
                  ) : null}
                  <noscript>
                    Showing the first {seed.view.results.length}. Filtering and the full list need JavaScript.
                  </noscript>
                </p>
              )}
            </>
          ) : view.count === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-line p-8 text-center">
              <p className="font-medium">No trials match all of these filters.</p>
              <p className="mt-1 text-sm text-ink-2">Try removing a filter, or search for a broader term.</p>
              <button
                type="button"
                onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}
                className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink"
              >
                Clear all filters
              </button>
            </div>
          ) : (
            <VirtualTrialList trials={view.results} />
          )}
        </section>
      </div>
    </div>
  );
}
