import { QualityFlag } from "@gte/shared";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DataFreshness } from "@/components/DataFreshness";
import { getIndex, getManifest } from "@/lib/data";
import { FLAG, formatIsoDate } from "@/lib/labels";

export const metadata: Metadata = { title: "About the data" };

export default async function AboutPage() {
  const [manifest, index] = await Promise.all([getManifest(), getIndex()]);
  const total = index.trials.length;
  const flagCounts = QualityFlag.options
    .map((f) => ({ flag: f, n: index.trials.filter((t) => t.flags.includes(f)).length }))
    .sort((a, b) => b.n - a.n);

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-3xl font-bold tracking-tight">About the data</h1>
      <p className="mt-3 text-lg text-ink-2">
        Where these {total} trials come from, how they&apos;re processed, and what to watch out for.
      </p>

      <Section title="Source and scope">
        <p>
          Every record comes from{" "}
          <a className="text-accent underline" href="https://clinicaltrials.gov">
            ClinicalTrials.gov
          </a>
          , the U.S. National Library of Medicine&apos;s public registry. This site includes:
        </p>
        <p className="mt-3 rounded-lg border border-line bg-surface-2 p-3 font-mono text-sm">
          {manifest.source.query}
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-ink-2">
          <li>
            <strong className="text-ink">Fetched:</strong>{" "}
            <DataFreshness fetchedAt={manifest.source.fetchedAt} />
          </li>
          <li>
            <strong className="text-ink">Published:</strong> {formatIsoDate(manifest.generatedAt)} (snapshot{" "}
            <code className="font-mono text-xs">{manifest.snapshotId}</code>)
          </li>
        </ul>
      </Section>

      <Section title="How complete is it?">
        <p className="text-ink-2">
          Registry records are written by each sponsor and are often incomplete or provisional. Rather than
          hide gaps, every trial is labelled with what&apos;s uncertain. Share of the {total} trials with each
          note:
        </p>
        {/* Single-series bar list: one hue, value labels on every bar, so it never relies on color. */}
        <ul className="mt-4 space-y-3" aria-label="Data-quality notes across all trials">
          {flagCounts.map(({ flag, n }) => (
            <li key={flag}>
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="font-medium">{FLAG[flag].label}</span>
                <span className="text-ink-2 tabular-nums">
                  {n} of {total} ({Math.round((n / total) * 100)}%)
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-surface-2" aria-hidden="true">
                <div
                  className="h-2 rounded-full"
                  style={{ width: `${(n / total) * 100}%`, background: "var(--seq-3)" }}
                />
              </div>
              <p className="mt-1 text-xs text-ink-3">{FLAG[flag].explain}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="How it's processed">
        <ol className="list-decimal space-y-2 pl-5 text-ink-2">
          <li>
            A scheduled job fetches the trials from the registry&apos;s API and checks each record against a
            schema. Records that don&apos;t fit are set aside for review instead of being guessed at.
          </li>
          <li>
            Each record is normalized: status and phase are grouped, dates keep whether they&apos;re estimated
            and how precise they are, and free-text conditions are tagged (e.g. 45 different spellings of
            &ldquo;recurrent glioblastoma&rdquo;).
          </li>
          <li>
            Only records that actually changed are saved, along with a history of what changed. The job
            refuses to publish if the data looks wrong — for example, if many trials vanish at once.
          </li>
          <li>The chart, list and trial pages are all built from the same published files.</li>
        </ol>
      </Section>

      <Section title="Known limitations">
        <ul className="list-disc space-y-2 pl-5 text-ink-2">
          <li>
            <strong className="text-ink">Labelling gaps.</strong> Sponsors choose their own condition labels.
            Trials that enroll people with recurrent glioblastoma but are labelled only
            &ldquo;Glioblastoma&rdquo; may be missing.
          </li>
          <li>
            <strong className="text-ink">Statuses can lag.</strong> A trial can stop recruiting before its
            record is updated. Trials not verified in two years are flagged as unverified.
          </li>
          <li>
            <strong className="text-ink">Not medical advice.</strong> Eligibility is decided by each study
            team. Use this to find trials worth asking your care team about.
          </li>
          <li>
            <strong className="text-ink">No contact details.</strong> We don&apos;t republish site staff
            names, emails or phone numbers. Each trial page links to the registry for contacts.
          </li>
        </ul>
      </Section>

      <Section title="Use the data">
        <p className="text-ink-2">The same files that build this site are published with it:</p>
        <ul className="mt-3 space-y-1 font-mono text-sm">
          <li>
            <a className="text-accent underline" href="/data/manifest.json">
              /data/manifest.json
            </a>
            <span className="font-sans text-ink-3">
              {" "}
              — which snapshot is current, when it was fetched, checksums
            </span>
          </li>
          <li>
            <a className="text-accent underline" href={`/data/${manifest.paths.index}`}>
              /data/…/index.json
            </a>
            <span className="font-sans text-ink-3"> — every trial&apos;s summary fields</span>
          </li>
          <li>
            <a className="text-accent underline" href={`/data/${manifest.paths.glossary}`}>
              /data/…/glossary.json
            </a>
            <span className="font-sans text-ink-3"> — the glossary</span>
          </li>
        </ul>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}
