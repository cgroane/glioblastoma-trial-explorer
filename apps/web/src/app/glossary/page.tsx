import type { GlossaryTerm } from "@gte/shared";
import type { Metadata } from "next";
import { getGlossary } from "@/lib/data";

export const metadata: Metadata = { title: "Glossary" };

const CATEGORY: Record<GlossaryTerm["category"], string> = {
  phase: "Trial phases",
  status: "Trial status",
  design: "Study design",
  dates: "Dates",
  disease: "The disease",
  biomarker: "Tumor biomarkers",
};

export default async function GlossaryPage() {
  const glossary = await getGlossary();
  const groups = Object.entries(CATEGORY).map(([cat, label]) => ({
    label,
    terms: glossary.filter((t) => t.category === cat),
  }));

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-3xl font-bold tracking-tight">Glossary</h1>
      <p className="mt-3 text-ink-2">
        Plain-language definitions of terms used in clinical trial records. Underlined terms throughout the
        site link here.
      </p>
      <nav aria-label="Glossary sections" className="mt-6 flex flex-wrap gap-2 text-sm">
        {groups.map((g) => (
          <a
            key={g.label}
            href={`#${slug(g.label)}`}
            className="rounded-full border border-line px-3 py-1 hover:bg-surface-2"
          >
            {g.label}
          </a>
        ))}
      </nav>
      {groups.map((g) => (
        <section key={g.label} aria-labelledby={slug(g.label)} className="mt-10">
          <h2 id={slug(g.label)} className="text-xl font-semibold">
            {g.label}
          </h2>
          <dl className="mt-4 space-y-4">
            {g.terms.map((t) => (
              <div
                key={t.slug}
                id={t.slug}
                className="scroll-mt-6 rounded-lg border border-line bg-surface p-4 target:border-accent"
              >
                <dt className="font-semibold">{t.term}</dt>
                <dd className="mt-1 text-ink-2">
                  {t.short}
                  {t.long && <span className="mt-2 block text-sm">{t.long}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-");
