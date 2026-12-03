"use client";

import type { TrialSummary } from "@gte/shared";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TrialCard } from "./TrialCard";

/**
 * The results list, windowed: only the cards near the viewport exist in the DOM (≈10–15 at a time), so
 * 100 trials and 50,000 trials cost the same to render and scroll. The page itself still scrolls (window
 * virtualization, not a scroll box inside the page), so scrolling, the scrollbar and keyboard paging behave
 * normally.
 *
 * Cards have different heights (titles wrap, some have data notes), so each rendered card is measured
 * and the estimate is only used for cards not yet seen.
 *
 * Accessibility: each item carries aria-posinset/aria-setsize, so a screen reader still announces
 * "item 4,210 of 12,000" even though the other items aren't in the DOM. Tabbing moves into the overscan
 * cards below the viewport, the browser scrolls them into view, and the next ones render — keyboard users
 * can walk the whole list. Trade-off: the browser's find-in-page only sees rendered cards; the search box
 * covers that need (and searches every trial).
 */
export function VirtualTrialList({ trials }: { trials: TrialSummary[] }) {
  const listRef = useRef<HTMLOListElement>(null);
  // Distance from the top of the document to the list. It changes when content above it changes height
  // (filter chips, the mobile filter panel, web fonts), so re-measure whenever the page resizes.
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setScrollMargin(Math.round(el.getBoundingClientRect().top + window.scrollY));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);

  const virtualizer = useWindowVirtualizer({
    count: trials.length,
    estimateSize: () => 270, // a typical card (measured: ~250–300 px); corrected per card once rendered
    gap: 12, // same spacing as the server-rendered list (space-y-3)
    overscan: 6,
    scrollMargin,
    getItemKey: (i) => trials[i]?.id ?? i, // keep measurements attached to trials across filter/sort changes
    useFlushSync: false, // React 19: let scroll updates batch instead of forcing sync renders
  });

  useBackButtonPosition(virtualizer, scrollMargin);

  return (
    <ol ref={listRef} className="relative mt-4" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((item) => {
        const t = trials[item.index];
        if (!t) return null;
        return (
          <li
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={item.index}
            aria-posinset={item.index + 1}
            aria-setsize={trials.length}
            className="absolute inset-x-0 top-0"
            style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
          >
            <TrialCard t={t} />
          </li>
        );
      })}
    </ol>
  );
}

type Virtualizer = ReturnType<typeof useWindowVirtualizer>;
const anchorKey = () => `gte:list-anchor:${window.location.search}`;

/**
 * Back button → same trial at the top of the screen. The browser's own scroll restoration can't do this for
 * a virtualized list: it restores a pixel offset before the list exists (the page is one screen tall until
 * the data loads), and pixel offsets drift anyway as cards get measured. So remember the TRIAL at the top
 * of the viewport, per URL, and scroll back to it once the list is ready. (When the browser restores the
 * page from its back/forward cache instead, nothing re-mounts and none of this runs.)
 */
function useBackButtonPosition(virtualizer: Virtualizer, scrollMargin: number) {
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || scrollMargin === 0) return; // wait until the list's position is measured
    restored.current = true;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "back_forward") return;
    try {
      const index = Number(sessionStorage.getItem(anchorKey()));
      if (index > 0 && index < virtualizer.options.count)
        virtualizer.scrollToIndex(index, { align: "start" });
    } catch {} // storage unavailable (private mode, blocked): just start at the top
  }, [virtualizer, scrollMargin]);

  useEffect(() => {
    const save = () => {
      const top = virtualizer.getVirtualItemForOffset(window.scrollY);
      try {
        sessionStorage.setItem(anchorKey(), String(top && window.scrollY > scrollMargin ? top.index : 0));
      } catch {}
    };
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [virtualizer, scrollMargin]);
}

/** The first page of results as plain HTML: what the server renders, and what shows until the data loads. */
export function StaticTrialList({ trials }: { trials: TrialSummary[] }) {
  return (
    <ol className="mt-4 space-y-3">
      {trials.map((t) => (
        <li key={t.id}>
          <TrialCard t={t} />
        </li>
      ))}
    </ol>
  );
}
