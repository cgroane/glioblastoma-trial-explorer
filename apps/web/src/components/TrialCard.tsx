import type { TrialSummary } from "@gte/shared";
import { FLAG, formatCount, formatPartialDate, INTERVENTION } from "@/lib/labels";
import { PhaseBadge, StatusBadge } from "./Badges";

/** One trial in the results list. Shows what a reader scans for; everything else is on the detail page. */
export function TrialCard({ t }: { t: TrialSummary }) {
  const notes = t.flags.filter((f) => f !== "status_unverified"); // unverified is already in the status badge
  return (
    <article className="rounded-xl border border-line bg-surface p-4 transition hover:border-ink-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={t.status} group={t.statusGroup} lastKnown={t.lastKnownStatus} />
        <PhaseBadge group={t.phaseGroup} />
        {t.hasResults && (
          <span className="rounded-full border border-line px-2.5 py-0.5 text-sm text-ink-2">
            Results posted
          </span>
        )}
      </div>

      <h3 className="mt-3 text-base leading-snug font-semibold text-pretty sm:text-lg">
        <a href={`/trials/${t.id}/`} className="text-ink hover:text-accent hover:underline">
          {t.title}
        </a>
      </h3>
      <p className="mt-1 font-mono text-xs text-ink-3">
        {t.id}
        {t.acronym && <> · {t.acronym}</>}
      </p>

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        <Fact label="Testing">
          {t.interventionTypes.length
            ? t.interventionTypes.map((i) => INTERVENTION[i].split(" (")[0]).join(", ")
            : "Not reported"}
        </Fact>
        <Fact label="Sponsor">{t.sponsor}</Fact>
        <Fact label="Start">
          {formatPartialDate(t.start)}
          {t.start?.kind === "estimated" && <Est />}
        </Fact>
        <Fact label="Enrollment">
          {formatCount(t.enrollment.count)}
          {t.enrollment.kind === "estimated" && <span className="text-ink-3"> (target)</span>}
        </Fact>
        <Fact label="Sites">
          {t.locationCount === 0
            ? "None listed"
            : `${t.locationCount} in ${t.countries.length} ${t.countries.length === 1 ? "country" : "countries"}`}
        </Fact>
      </dl>

      {notes.length > 0 && (
        <p className="mt-3 text-xs text-ink-3">
          <span className="font-medium">Data notes:</span> {notes.map((f) => FLAG[f].label).join(" · ")}
        </p>
      )}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 text-ink-3">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  );
}

export function Est() {
  return (
    <abbr title="Estimated — a planned date, not confirmed" className="ml-1 text-ink-3 no-underline">
      (est.)
    </abbr>
  );
}
