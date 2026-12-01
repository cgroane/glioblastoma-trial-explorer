import { GLOSSARY, Glossary } from "@gte/shared";
import { describe, expect, it } from "vitest";
import { fixtureTrial } from "../testkit.ts";
import { applyOverrides, loadOverrides, Override } from "./overrides.ts";

const trial = fixtureTrial(0);
const override = {
  id: trial.id,
  patch: { summary: "Plain-language summary written by a curator." },
  note: "Registry summary is a copy of the protocol title; replaced with a readable summary.",
  author: "curator",
  date: "2026-12-01",
};

describe("overrides", () => {
  it("applies the patch and records what was overridden and why", () => {
    const { trials, unmatched } = applyOverrides([trial], [Override.parse(override)]);
    expect(trials[0]?.summary).toBe(override.patch.summary);
    expect(trials[0]?.curation).toEqual({ note: override.note, overriddenFields: ["summary"] });
    expect(unmatched).toEqual([]);
  });

  it("cannot patch registry facts like status or dates", () => {
    expect(Override.safeParse({ ...override, patch: { status: "COMPLETED" } }).success).toBe(false);
  });

  it("reports overrides that match no trial (stale corrections)", () => {
    const stale = Override.parse({ ...override, id: "NCT99999999" });
    expect(applyOverrides([trial], [stale]).unmatched).toEqual(["NCT99999999"]);
  });

  it("the committed overrides file is valid", async () => {
    await expect(loadOverrides()).resolves.toBeInstanceOf(Array);
  });
});

describe("glossary", () => {
  it("is valid: unique slugs, short definitions within tooltip length", () => {
    expect(Glossary.safeParse(GLOSSARY).success).toBe(true);
  });
});
