"use client";

import { useEffect, useState } from "react";
import { formatIsoDate } from "@/lib/labels";

/** Snapshots older than this get a visible warning — the nightly sync should never let data get this old. */
export const STALE_AFTER_HOURS = 48;

/**
 * "Data as of …" with an honest staleness warning.
 *
 * The page is static, so "how old is this data" can't be decided at build time — a page built today may be
 * served for days. The absolute date renders on the server; the relative age and the stale warning are
 * computed in the browser against the reader's clock.
 */
export function DataFreshness({ fetchedAt, compact = false }: { fetchedAt: string; compact?: boolean }) {
  const [ageHours, setAgeHours] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setAgeHours((Date.now() - Date.parse(fetchedAt)) / 3_600_000);
    update();
    const t = setInterval(update, 60_000);
    return () => clearInterval(t);
  }, [fetchedAt]);

  const stale = ageHours !== null && ageHours > STALE_AFTER_HOURS;
  const relative =
    ageHours === null
      ? null
      : ageHours < 1
        ? "less than an hour ago"
        : ageHours < 48
          ? `${Math.floor(ageHours)} hour${Math.floor(ageHours) === 1 ? "" : "s"} ago`
          : `${Math.floor(ageHours / 24)} days ago`;

  return (
    <span
      className={
        stale
          ? "inline-flex items-center gap-1.5 rounded-md border border-warn/60 bg-warn-bg px-2 py-0.5 text-warn-ink"
          : "text-ink-3"
      }
    >
      {stale && <span aria-hidden="true">!</span>}
      <span>
        {compact ? "Data from " : "Registry data fetched "}
        <time dateTime={fetchedAt}>{formatIsoDate(fetchedAt)}</time>
        {relative && <> ({relative})</>}
        {stale && <> — may be out of date</>}
      </span>
    </span>
  );
}
