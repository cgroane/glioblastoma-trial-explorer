import { preload } from "react-dom";
import { DataFreshness } from "@/components/DataFreshness";
import { Explorer, type ExplorerSeed } from "@/components/Explorer";
import { Term } from "@/components/Term";
import { getIndex, getManifest } from "@/lib/data";
import { computeView, EMPTY_FILTERS, filterOptions, indexTrials } from "@/lib/filters";

/**
 * Trials rendered into the HTML. The rest load as data after hydration — inlining every trial would make the
 * page grow ~3.5 KB per trial (≈70 MB at 20k trials); this keeps it constant.
 */
const FIRST_PAGE = 25;

export default async function Home() {
  const [manifest, index] = await Promise.all([getManifest(), getIndex()]);
  const trials = index.trials;

  // Headline numbers: computed from the same index the explorer uses.
  const open = trials.filter((t) => t.statusGroup === "open").length;
  const unverified = trials.filter((t) => t.statusGroup === "unverified").length;
  const countries = new Set(trials.flatMap((t) => t.countries)).size;
  const withResults = trials.filter((t) => t.hasResults).length;

  // The explorer's first paint, computed here with the same functions the browser uses afterwards.
  const indexUrl = `/data/${manifest.paths.index}`;
  const view = computeView(indexTrials(trials), EMPTY_FILTERS);
  const seed: ExplorerSeed = {
    snapshotId: manifest.snapshotId,
    indexUrl,
    total: trials.length,
    options: filterOptions(trials),
    view: { ...view, results: view.results.slice(0, FIRST_PAGE) },
  };
  // Start downloading the full index from <head>, in parallel with the JS bundle, not after hydration.
  preload(indexUrl, { as: "fetch", crossOrigin: "anonymous" });

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">
          Recurrent glioblastoma clinical trials
        </h1>
        <p className="mt-3 text-lg text-ink-2">
          {trials.length.toLocaleString("en-US")} <Term slug="interventional">interventional</Term> trials for{" "}
          <Term slug="recurrent">recurrent</Term> <Term slug="glioblastoma">glioblastoma</Term> that started
          in 2020 or later. See what&apos;s open, what&apos;s being tested, and how complete the information
          is.
        </p>
        <p className="mt-2 text-sm">
          <DataFreshness fetchedAt={manifest.source.fetchedAt} compact />
        </p>
      </div>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="At a glance">
        <Stat label="Open to enrollment" value={open} of={trials.length} />
        <Stat label="Countries with sites" value={countries} />
        <Stat label="With posted results" value={withResults} of={trials.length} />
        <Stat
          label="Status unverified 2+ years"
          value={unverified}
          of={trials.length}
          href="/?status=unverified"
        />
      </ul>

      <Explorer seed={seed} />
    </div>
  );
}

function Stat({ label, value, of, href }: { label: string; value: number; of?: number; href?: string }) {
  const body = (
    <>
      <span className="block text-sm text-ink-2">{label}</span>
      <span className="mt-1 block text-3xl font-semibold tabular-nums">
        {value.toLocaleString("en-US")}
        {of !== undefined && (
          <span className="ml-1 text-base font-normal text-ink-3">/ {of.toLocaleString("en-US")}</span>
        )}
      </span>
    </>
  );
  return (
    <li>
      {href ? (
        <a
          href={href}
          className="block h-full rounded-xl border border-line bg-surface p-4 hover:border-ink-3"
        >
          {body}
        </a>
      ) : (
        <div className="h-full rounded-xl border border-line bg-surface p-4">{body}</div>
      )}
    </li>
  );
}
