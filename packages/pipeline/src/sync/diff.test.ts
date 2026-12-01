import { describe, expect, it } from "vitest";
import { fixtureTrial } from "../testkit.ts";
import { diffTrials } from "./diff.ts";
import { planChange } from "./sync.ts";

const base = fixtureTrial(0);
const stored = (over: Partial<Parameters<typeof planChange>[0] & object> = {}) => ({
  id: base.id,
  inCohort: true,
  contentKey: `${base.source.rawSha256}:v1`,
  firstSeenAt: "2026-01-01T00:00:00.000Z",
  trial: base,
  ...over,
});

describe("diffTrials", () => {
  it("reports nothing for identical trials", () => {
    expect(diffTrials(base, structuredClone(base))).toEqual([]);
  });

  it("describes reader-meaningful changes with before/after values", () => {
    const next = structuredClone(base);
    next.status = "COMPLETED";
    next.enrollment = { count: 42, kind: "actual" };
    const fields = diffTrials(base, next).map((c) => c.field);
    expect(fields).toEqual(["status", "enrollment"]);
    expect(diffTrials(base, next)[0]).toEqual({ field: "status", from: base.status, to: "COMPLETED" });
  });

  it("ignores long free-text edits (typo fixes would drown the signal)", () => {
    const next = structuredClone(base);
    next.description = `${next.description ?? ""} (typo fixed)`;
    expect(diffTrials(base, next)).toEqual([]);
  });
});

describe("planChange", () => {
  const key = `${base.source.rawSha256}:v1`;

  it("adds unseen trials", () => {
    expect(planChange(undefined, base, key)?.kind).toBe("added");
  });

  it("skips unchanged trials entirely (no write → no Stream event → no rebuild)", () => {
    expect(planChange(stored(), base, key)).toBeNull();
  });

  it("labels upstream changes as 'updated'", () => {
    const next = structuredClone(base);
    next.source.rawSha256 = "f".repeat(64);
    expect(planChange(stored(), next, `${"f".repeat(64)}:v1`)?.kind).toBe("updated");
  });

  it("labels same-bytes/new-normalizer rewrites as 'renormalized', not as a registry change", () => {
    expect(planChange(stored(), base, `${base.source.rawSha256}:v2`)?.kind).toBe("renormalized");
  });

  it("rewrites stored data that no longer matches the schema", () => {
    expect(planChange(stored({ trial: null }), base, key)?.kind).toBe("renormalized");
  });

  it("marks a trial that comes back into the cohort as 'rejoined'", () => {
    const plan = planChange(stored({ inCohort: false }), base, key);
    expect(plan?.kind).toBe("rejoined");
    expect(plan?.fields[0]).toEqual({ field: "inCohort", from: false, to: true });
  });
});
