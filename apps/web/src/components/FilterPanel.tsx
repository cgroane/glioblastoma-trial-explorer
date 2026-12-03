"use client";

import type { ReactNode } from "react";
import { Term } from "./Term";

export interface Option<V extends string> {
  value: V;
  label: string;
  glossary?: string | undefined;
  count: number;
}

/**
 * A facet as a real <fieldset> of checkboxes: native keyboard behavior, grouped and labelled for screen
 * readers. Counts show how many trials each option would match given the other filters; options that
 * would match nothing are disabled (unless already checked, so they can always be unchecked).
 */
export function CheckboxGroup<V extends string>({
  legend,
  options,
  selected,
  onChange,
  hint,
}: {
  legend: string;
  options: Option<V>[];
  selected: V[];
  onChange: (next: V[]) => void;
  hint?: ReactNode;
}) {
  return (
    <fieldset className="border-t border-line pt-4">
      <legend className="text-sm font-semibold text-ink">{legend}</legend>
      {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
      <ul className="mt-2 space-y-1">
        {options.map((o) => {
          const checked = selected.includes(o.value);
          const disabled = o.count === 0 && !checked;
          return (
            <li key={o.value}>
              <label
                className={`flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-surface-2 ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
              >
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--accent)]"
                  checked={checked}
                  disabled={disabled}
                  onChange={() =>
                    onChange(checked ? selected.filter((v) => v !== o.value) : [...selected, o.value])
                  }
                />
                <span className="flex-1">
                  {o.glossary ? <Term slug={o.glossary}>{o.label}</Term> : o.label}
                </span>
                <span className="text-xs text-ink-3 tabular-nums">
                  {o.count}
                  <span className="sr-only"> trials</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
