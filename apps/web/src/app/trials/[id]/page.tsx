import type { Location, Trial } from "@gte/shared";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PhaseBadge, StatusBadge } from "@/components/Badges";
import { Term } from "@/components/Term";
import { Est } from "@/components/TrialCard";
import { getIndex, getTrial } from "@/lib/data";
import { FLAG, formatCount, formatIsoDate, formatPartialDate, INTERVENTION, STATUS } from "@/lib/labels";

/** One static page per trial, generated at build from the snapshot index (static export requires this). */
export async function generateStaticParams() {
  return (await getIndex()).trials.map((t) => ({ id: t.id }));
}
export const dynamicParams = false;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTrial((await params).id);
  return { title: t.acronym ? `${t.acronym}: ${t.title}` : t.title, description: t.summary?.slice(0, 160) };
}

export default async function TrialPage({ params }: Props) {
  const t = await getTrial((await params).id);
  const recruitingSites = t.locations.filter((l) => l.status === "RECRUITING").length;

  return (
    <article className="mx-auto max-w-3xl">
      <nav aria-label="Breadcrumb" className="text-sm">
        <a href="/" className="text-accent hover:underline">
          ← All trials
        </a>
      </nav>

      <header className="mt-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={t.status} group={t.statusGroup} lastKnown={t.lastKnownStatus} />
          <PhaseBadge group={t.phaseGroup} />
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-balance sm:text-3xl">{t.title}</h1>
        <p className="mt-2 font-mono text-sm text-ink-3">
          {t.id}
          {t.acronym && <> · {t.acronym}</>}
        </p>
        {t.officialTitle && t.officialTitle !== t.title && (
          <p className="mt-2 text-sm text-ink-2">
            <span className="font-medium">Official title:</span> {t.officialTitle}
          </p>
        )}
      </header>

      {t.statusGroup === "unverified" && (
        <Callout tone="warn" title="This trial's status hasn't been verified in over two years">
          It was last reported as{" "}
          <strong>{t.lastKnownStatus ? STATUS[t.lastKnownStatus].label : "unknown"}</strong>
          {t.statusVerified && (
            <> (last verified {formatPartialDate({ date: t.statusVerified, precision: "month" })})</>
          )}
          . It may have finished, stopped, or changed — check the registry or ask the study team before
          relying on these details.
        </Callout>
      )}
      {t.whyStopped && (
        <Callout tone="neutral" title={`Why it ${t.status === "SUSPENDED" ? "was paused" : "stopped"}`}>
          {t.whyStopped}
        </Callout>
      )}
      {t.curation.note && (
        <Callout tone="neutral" title="Edited by a curator">
          {t.curation.note}{" "}
          <span className="text-ink-3">(Changed: {t.curation.overriddenFields.join(", ")}.)</span>
        </Callout>
      )}

      <Section title="At a glance">
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          <Fact label="Status">
            <Term slug={STATUS[t.status].glossary}>{STATUS[t.status].label}</Term>
          </Fact>
          <Fact label={<Term slug="enrollment">Enrollment</Term>}>
            {formatCount(t.enrollment.count)}
            {t.enrollment.kind && (
              <span className="text-ink-3"> ({t.enrollment.kind === "estimated" ? "target" : "actual"})</span>
            )}
          </Fact>
          <Fact label="Start">
            {formatPartialDate(t.dates.start)}
            {t.dates.start?.kind === "estimated" && <Est />}
          </Fact>
          <Fact label={<Term slug="primary-completion">Primary completion</Term>}>
            {formatPartialDate(t.dates.primaryCompletion)}
            {t.dates.primaryCompletion?.kind === "estimated" && <Est />}
          </Fact>
          <Fact label={<Term slug="sponsor">Sponsor</Term>}>{t.sponsor.name}</Fact>
          <Fact label="Collaborators">
            {t.collaborators.length ? t.collaborators.map((c) => c.name).join("; ") : "None listed"}
          </Fact>
          <Fact label={<Term slug="randomized">Allocation</Term>}>{humanize(t.design.allocation)}</Fact>
          <Fact label={<Term slug="masking">Masking</Term>}>{humanize(t.design.masking)}</Fact>
        </dl>
      </Section>

      {t.summary && (
        <Section title="Summary">
          <p className="leading-relaxed whitespace-pre-line text-ink">{t.summary}</p>
          {t.description && (
            <details className="mt-4 rounded-lg border border-line p-4">
              <summary className="cursor-pointer font-medium">Detailed description</summary>
              <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-ink-2">{t.description}</p>
            </details>
          )}
        </Section>
      )}

      <Section title="What's being tested">
        {t.interventions.length === 0 ? (
          <p className="text-ink-2">No interventions are listed.</p>
        ) : (
          <ul className="space-y-3">
            {t.interventions.map((i) => (
              <li key={`${i.type}-${i.name}`} className="rounded-lg border border-line p-4">
                <p className="font-medium">
                  {i.name} <span className="text-sm font-normal text-ink-3">· {INTERVENTION[i.type]}</span>
                </p>
                {i.otherNames.length > 0 && (
                  <p className="mt-1 text-sm text-ink-3">Also known as: {i.otherNames.join(", ")}</p>
                )}
                {i.description && <p className="mt-2 text-sm text-ink-2">{i.description}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Who can join">
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-3">
          <Fact label="Ages">{ageRange(t)}</Fact>
          <Fact label="Sex">{humanize(t.eligibility.sex)}</Fact>
          <Fact label="Healthy volunteers">
            {t.eligibility.healthyVolunteers === null
              ? "Not reported"
              : t.eligibility.healthyVolunteers
                ? "Yes"
                : "No"}
          </Fact>
        </dl>
        <p className="mt-3 text-sm text-ink-2">
          Conditions listed by the sponsor: {t.conditions.raw.join("; ") || "none"}
        </p>
        {t.eligibility.criteria && (
          <details className="mt-4 rounded-lg border border-line p-4">
            {/* Plain text only: a <summary> is itself a button, so a glossary button inside it would be a
                control inside a control (axe: nested-interactive). The term is explained once opened. */}
            <summary className="cursor-pointer font-medium">Full eligibility criteria</summary>
            <p className="mt-3 text-sm text-ink-2">
              The sponsor&apos;s own <Term slug="eligibility">eligibility criteria</Term>, as registered.
            </p>
            <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-ink-2">
              {t.eligibility.criteria}
            </p>
          </details>
        )}
      </Section>

      <Section title="Where">
        <Locations locations={t.locations} recruiting={recruitingSites} />
      </Section>

      <Section title="About this record">
        {t.flags.length > 0 ? (
          <ul className="space-y-2 text-sm">
            {t.flags.map((f) => (
              <li key={f}>
                <span className="font-medium">{FLAG[f].label}:</span>{" "}
                <span className="text-ink-2">{FLAG[f].explain}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">No data-quality notes for this record.</p>
        )}
        <p className="mt-4 text-sm text-ink-2">
          First posted {formatIsoDate(t.dates.firstPosted)} · last updated on the registry{" "}
          {formatIsoDate(t.dates.lastUpdated)}.
        </p>
        <p className="mt-4">
          <a
            href={t.source.url}
            className="inline-flex items-center gap-1 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink hover:opacity-90"
            rel="noopener"
          >
            View on ClinicalTrials.gov, including study contacts <span aria-hidden="true">↗</span>
          </a>
        </p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-4 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-ink">{children}</dd>
    </div>
  );
}

function Callout({
  tone,
  title,
  children,
}: {
  tone: "warn" | "neutral";
  title: string;
  children: ReactNode;
}) {
  const cls = tone === "warn" ? "border-warn/60 bg-warn-bg" : "border-line bg-surface-2";
  return (
    <aside className={`mt-6 rounded-xl border p-4 ${cls}`}>
      <p className={`font-semibold ${tone === "warn" ? "text-warn-ink" : "text-ink"}`}>
        {tone === "warn" && <span aria-hidden="true">! </span>}
        {title}
      </p>
      <p className="mt-1 text-sm text-ink-2">{children}</p>
    </aside>
  );
}

function Locations({ locations, recruiting }: { locations: Location[]; recruiting: number }) {
  if (!locations.length) {
    return (
      <p className="text-ink-2">The registry lists no study sites. Check ClinicalTrials.gov for contacts.</p>
    );
  }
  const byCountry = new Map<string, Location[]>();
  for (const l of locations) {
    const key = l.country ?? "Country not given";
    byCountry.set(key, [...(byCountry.get(key) ?? []), l]);
  }
  const groups = [...byCountry.entries()].sort((a, b) => b[1].length - a[1].length);
  return (
    <div>
      <p className="text-ink-2">
        {locations.length} site{locations.length === 1 ? "" : "s"} in {groups.length}{" "}
        {groups.length === 1 ? "country" : "countries"}
        {recruiting > 0 && `, ${recruiting} marked as recruiting`}.
      </p>
      <div className="mt-4 space-y-2">
        {groups.map(([country, ls], i) => (
          <details
            key={country}
            className="rounded-lg border border-line p-3"
            open={i === 0 && ls.length <= 12}
          >
            <summary className="cursor-pointer font-medium">
              {country} <span className="font-normal text-ink-3">({ls.length})</span>
            </summary>
            <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {ls.map((l, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static, never-reordered list; the registry can list the same site twice, so no field combination is unique.
                <li key={`${l.facility}-${j}`} className="text-ink-2">
                  <span className="text-ink">{l.facility ?? "Unnamed site"}</span>
                  {[l.city, l.state].filter(Boolean).length > 0 && (
                    <> — {[l.city, l.state].filter(Boolean).join(", ")}</>
                  )}
                  {l.status === "RECRUITING" && <span className="ml-1 text-good-ink">· recruiting</span>}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}

const humanize = (s: string | null) =>
  s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "Not reported";

function ageRange(t: Trial) {
  const { minAge, maxAge } = t.eligibility;
  if (!minAge && !maxAge) return "Not reported";
  if (minAge && maxAge) return `${minAge} to ${maxAge}`;
  return minAge ? `${minAge} and older` : `Up to ${maxAge}`;
}
