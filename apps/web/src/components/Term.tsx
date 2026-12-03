"use client";

import type { Glossary, GlossaryTerm } from "@gte/shared";
import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";

const GlossaryContext = createContext<Map<string, GlossaryTerm>>(new Map());

export function GlossaryProvider({ glossary, children }: { glossary: Glossary; children: ReactNode }) {
  return <GlossaryContext value={new Map(glossary.map((t) => [t.slug, t]))}>{children}</GlossaryContext>;
}

/**
 * Inline definition for jargon ("Phase 1/2", "Terminated", "IDH-wildtype").
 *
 * A real <button> (keyboard + screen reader reachable) that toggles a small popover. Works by click/tap/Enter
 * rather than hover-only, so it's usable on touch screens. Escape or clicking elsewhere closes it, and focus
 * stays on the button. If the slug has no definition, the text renders plainly.
 */
export function Term({ slug, children }: { slug: string; children: ReactNode }) {
  const term = useContext(GlossaryContext).get(slug);
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [open]);

  if (!term) return <>{children}</>;

  return (
    <span ref={ref} className="relative inline">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="cursor-help underline decoration-ink-3 decoration-dotted underline-offset-4 hover:decoration-accent"
      >
        {children}
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className="absolute top-full left-0 z-30 mt-2 block w-72 max-w-[80vw] rounded-lg border border-line bg-surface p-3 text-left text-sm font-normal text-ink shadow-lg"
        >
          <span className="block font-semibold">{term.term}</span>
          <span className="mt-1 block text-ink-2">{term.short}</span>
          <a href={`/glossary/#${term.slug}`} className="mt-2 inline-block text-accent underline">
            More in the glossary
          </a>
        </span>
      )}
    </span>
  );
}
