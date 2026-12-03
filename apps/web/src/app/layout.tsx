import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { DataFreshness } from "@/components/DataFreshness";
import { GlossaryProvider } from "@/components/Term";
import { getGlossary, getManifest } from "@/lib/data";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Recurrent Glioblastoma Trial Explorer", template: "%s · GBM Trial Explorer" },
  description:
    "Explore interventional clinical trials for recurrent glioblastoma: what's open, what's being tested, and how complete the registry information is.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcfcfb" },
    { media: "(prefers-color-scheme: dark)", color: "#121211" },
  ],
};

const NAV = [
  { href: "/", label: "Explore" },
  { href: "/glossary/", label: "Glossary" },
  { href: "/about/", label: "About the data" },
];

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [manifest, glossary] = await Promise.all([getManifest(), getGlossary()]);
  return (
    <html lang="en">
      <body className="min-h-dvh font-sans text-ink antialiased">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-accent px-4 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>
        <GlossaryProvider glossary={glossary}>
          <header className="border-b border-line bg-surface">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
              <a href="/" className="font-semibold tracking-tight text-ink">
                GBM Trial Explorer
              </a>
              <nav aria-label="Main">
                <ul className="flex gap-1 text-sm">
                  {NAV.map((n) => (
                    <li key={n.href}>
                      <a
                        href={n.href}
                        className="rounded-md px-3 py-2 text-ink-2 hover:bg-surface-2 hover:text-ink"
                      >
                        {n.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </header>

          <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:py-10">
            {children}
          </main>

          <footer className="border-t border-line">
            <div className="mx-auto max-w-6xl space-y-2 px-4 py-6 text-sm text-ink-3">
              <p>
                <DataFreshness fetchedAt={manifest.source.fetchedAt} /> · snapshot{" "}
                <code className="font-mono text-xs">{manifest.snapshotId}</code>
              </p>
              <p>
                Source: ClinicalTrials.gov. For information only — not medical advice. Talk to your care team
                before making treatment decisions.
              </p>
            </div>
          </footer>
        </GlossaryProvider>
      </body>
    </html>
  );
}
