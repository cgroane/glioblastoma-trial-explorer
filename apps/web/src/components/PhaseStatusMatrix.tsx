"use client";

import type { PhaseGroup, StatusGroup } from "@gte/shared";
import { useState } from "react";
import { PHASE_GROUP, STATUS_GROUP } from "@/lib/labels";
import { StatusGroupIcon } from "./Badges";
import { Term } from "./Term";

type Key = `${StatusGroup}|${PhaseGroup}`;

interface Props {
  counts: Map<Key, number>;
  rows: StatusGroup[];
  cols: PhaseGroup[];
  selectedStatus: StatusGroup[];
  selectedPhase: PhaseGroup[];
  /** null = "all" on that axis. */
  onSelect: (status: StatusGroup | null, phase: PhaseGroup | null) => void;
}

const BINS = 5;

/**
 * Status × phase heatmap — answers "where do these trials stand?" at a glance, and doubles as the main
 * filter: selecting a cell lists exactly those trials below. Counts respect every other active filter
 * (search, intervention, biomarker…), so the grid and the list are always computed from the same rows.
 *
 * Accessibility: it IS a <table> (caption, scoped headers), so screen readers navigate it natively and
 * it doubles as the chart's table view. Each count is a button with a full sentence label. Color is a
 * single validated blue ramp and always paired with the number itself.
 */
export function PhaseStatusMatrix({ counts, rows, cols, selectedStatus, selectedPhase, onSelect }: Props) {
  const [readout, setReadout] = useState<string | null>(null);

  const get = (s: StatusGroup, p: PhaseGroup) => counts.get(`${s}|${p}`) ?? 0;
  const rowTotal = (s: StatusGroup) => cols.reduce((n, p) => n + get(s, p), 0);
  const colTotal = (p: PhaseGroup) => rows.reduce((n, s) => n + get(s, p), 0);
  const total = rows.reduce((n, s) => n + rowTotal(s), 0);
  const max = Math.max(1, ...rows.flatMap((s) => cols.map((p) => get(s, p))));
  const bin = (n: number) => Math.min(BINS, Math.max(1, Math.ceil((n / max) * BINS)));

  const only = <T,>(sel: T[], v: T) => sel.length === 1 && sel[0] === v;
  const isSelected = (s: StatusGroup | null, p: PhaseGroup | null) =>
    (s === null ? selectedStatus.length === 0 : only(selectedStatus, s)) &&
    (p === null ? selectedPhase.length === 0 : only(selectedPhase, p));

  const describeCell = (s: StatusGroup | null, p: PhaseGroup | null, n: number) => {
    const where = [p ? PHASE_GROUP[p].label : "All phases", s ? STATUS_GROUP[s].label : "all statuses"].join(
      ", ",
    );
    const pct = total ? Math.round((n / total) * 100) : 0;
    return `${where}: ${n} trial${n === 1 ? "" : "s"} (${pct}% of ${total})`;
  };

  const cellButton = (s: StatusGroup | null, p: PhaseGroup | null, n: number, variant: "cell" | "total") => {
    const selected = isSelected(s, p);
    const label = describeCell(s, p, n);
    if (n === 0) {
      return (
        <span className="flex h-11 items-center justify-center text-ink-3" role="img" aria-label={`${label}`}>
          ·
        </span>
      );
    }
    const b = bin(n);
    return (
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${label}. ${selected ? "Selected — select again to clear." : "Show these trials."}`}
        onClick={() => (selected ? onSelect(null, null) : onSelect(s, p))}
        onMouseEnter={() => setReadout(label)}
        onFocus={() => setReadout(label)}
        onMouseLeave={() => setReadout(null)}
        onBlur={() => setReadout(null)}
        className={[
          "matrix-cell flex h-11 w-full min-w-11 items-center justify-center rounded-md text-sm font-semibold tabular-nums transition",
          variant === "total"
            ? "border border-line bg-surface-2 text-ink hover:border-accent"
            : "hover:opacity-85",
          selected ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : "",
        ].join(" ")}
        style={
          variant === "cell" ? { background: `var(--seq-${b})`, color: `var(--seq-ink-${b})` } : undefined
        }
      >
        {n}
      </button>
    );
  };

  // Legend: the count range each bin covers, from the same formula that colors cells (bin = ⌈n/max·5⌉).
  // When max is small some bins can't occur; they're omitted rather than shown with an empty range.
  const legend = Array.from({ length: BINS }, (_, i) => {
    const lo = Math.floor((i * max) / BINS) + 1;
    const hi = Math.floor(((i + 1) * max) / BINS);
    return { b: i + 1, lo, hi };
  })
    .filter((l) => l.hi >= l.lo)
    .map((l) => ({ b: l.b, text: l.lo === l.hi ? `${l.hi}` : `${l.lo}–${l.hi}` }));

  return (
    <div>
      <p className="mb-2 text-xs text-ink-3 sm:hidden">Scroll sideways to see every phase.</p>
      <div className="overflow-x-auto">
        {/* table-fixed: equal-width count columns regardless of header text length. */}
        <table className="w-full min-w-[34rem] table-fixed border-separate border-spacing-1">
          <caption className="sr-only">
            Number of trials by status (rows) and phase (columns). Select a count to list those trials.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="w-28 text-left text-xs font-medium text-ink-3 sm:w-48">
                <span className="sr-only">Status</span>
              </th>
              {cols.map((p) => (
                <th key={p} scope="col" className="px-1 pb-1 text-center text-xs font-medium text-ink-2">
                  <Term slug={PHASE_GROUP[p].glossary}>
                    <span className="hidden sm:inline">{PHASE_GROUP[p].label.replace("Phase ", "Ph ")}</span>
                    <span className="sm:hidden">{PHASE_GROUP[p].short}</span>
                  </Term>
                </th>
              ))}
              <th scope="col" className="px-1 pb-1 text-center text-xs font-medium text-ink-3">
                All
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s}>
                <th scope="row" className="pr-2 text-left text-sm font-medium whitespace-nowrap text-ink">
                  <StatusGroupIcon group={s} />{" "}
                  <span className="hidden sm:inline">{STATUS_GROUP[s].label}</span>
                  <span className="sm:hidden">{STATUS_GROUP[s].short}</span>
                </th>
                {cols.map((p) => (
                  <td key={p}>{cellButton(s, p, get(s, p), "cell")}</td>
                ))}
                <td>{cellButton(s, null, rowTotal(s), "total")}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="pr-2 text-left text-sm font-medium text-ink-3">
                All statuses
              </th>
              {cols.map((p) => (
                <td key={p}>{cellButton(null, p, colTotal(p), "total")}</td>
              ))}
              <td>{cellButton(null, null, total, "total")}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        {/* Hover/focus readout: a details line instead of a floating tooltip (never clipped, never covers data). */}
        <p className="min-h-5 text-ink-2" aria-hidden="true">
          {readout ?? "Hover or focus a count for details; select it to filter the list."}
        </p>
        <div className="flex items-center gap-2 text-ink-3" aria-hidden="true">
          <span>Fewer</span>
          {legend.map((l) => (
            <span key={l.b} className="flex flex-col items-center gap-0.5">
              <span className="block h-3 w-6 rounded-sm" style={{ background: `var(--seq-${l.b})` }} />
              <span className="text-[10px] tabular-nums">{l.text}</span>
            </span>
          ))}
          <span>More trials</span>
        </div>
      </div>
    </div>
  );
}
