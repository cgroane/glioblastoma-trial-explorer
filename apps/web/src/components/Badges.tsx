import type { OverallStatus, PhaseGroup, StatusGroup } from "@gte/shared";
import { PHASE_GROUP, STATUS, STATUS_GROUP } from "@/lib/labels";
import { Term } from "./Term";

/**
 * Status is never color-alone: every badge has a text label and a shape (● open, ◐ running, ■ finished,
 * ✕ stopped, ! unverified). Only two states use reserved status colors — open (good) and unverified
 * (warning); everything else is neutral, so color draws the eye only where it matters.
 */
const GROUP_STYLE: Record<StatusGroup, { icon: string; className: string }> = {
  open: { icon: "●", className: "border-good/40 text-good-ink" },
  running: { icon: "◐", className: "border-line text-ink-2" },
  paused: { icon: "Ⅱ", className: "border-line text-ink-2" },
  finished: { icon: "■", className: "border-line text-ink-2" },
  stopped_early: { icon: "✕", className: "border-line text-ink-2" },
  unverified: { icon: "!", className: "border-warn/60 bg-warn-bg text-warn-ink" },
  other: { icon: "○", className: "border-line text-ink-2" },
};

export function StatusBadge({
  status,
  group,
  lastKnown,
}: {
  status: OverallStatus;
  group: StatusGroup;
  lastKnown?: OverallStatus | null;
}) {
  const style = GROUP_STYLE[group];
  const s = STATUS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium ${style.className}`}
    >
      <span aria-hidden="true">{style.icon}</span>
      <Term slug={s.glossary}>{s.label}</Term>
      {lastKnown && (
        <span className="font-normal">· last known: {STATUS[lastKnown].label.toLowerCase()}</span>
      )}
    </span>
  );
}

export function StatusGroupIcon({ group }: { group: StatusGroup }) {
  return <span aria-hidden="true">{GROUP_STYLE[group].icon}</span>;
}

export function PhaseBadge({ group }: { group: PhaseGroup }) {
  const p = PHASE_GROUP[group];
  return (
    <span className="inline-flex items-center rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-sm font-medium text-ink">
      <Term slug={p.glossary}>{p.label}</Term>
    </span>
  );
}

export const statusGroupLabel = (g: StatusGroup) => STATUS_GROUP[g].label;
