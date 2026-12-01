import { Trial } from "@gte/shared";
import { describe, expect, it } from "vitest";
import fixture from "../../fixtures/ctgov/studies.json" with { type: "json" };
import { normalizeStudy } from "./normalize.ts";

/** A minimal valid upstream study; tests override pieces of it. */
function rawStudy(overrides: { status?: Record<string, unknown>; design?: Record<string, unknown> } = {}) {
  return {
    protocolSection: {
      identificationModule: { nctId: "NCT00000001", briefTitle: "  A test trial  " },
      statusModule: { overallStatus: "RECRUITING", ...overrides.status },
      designModule: { phases: ["PHASE2"], ...overrides.design },
      conditionsModule: { conditions: ["Recurrent Glioblastoma"] },
    },
    hasResults: false,
  };
}

function ok(raw: unknown) {
  const r = normalizeStudy(raw);
  if (!r.ok) throw new Error(`expected ok, got ${r.stage}: ${r.errors.join("; ")}`);
  return r.trial;
}

describe("normalizeStudy — the recorded dataset", () => {
  const results = fixture.studies.map(normalizeStudy);
  const trials = results.flatMap((r) => (r.ok ? [r.trial] : []));

  it("normalizes every recorded study", () => {
    const failures = results.filter((r) => !r.ok);
    expect(failures).toEqual([]);
    expect(trials.length).toBe(fixture.studies.length);
  });

  it("produces output that satisfies the shared Trial contract", () => {
    for (const t of trials) expect(Trial.safeParse(t).success).toBe(true);
  });

  it("has unique ids", () => {
    expect(new Set(trials.map((t) => t.id)).size).toBe(trials.length);
  });

  it("never publishes site contact details (names, emails, phones)", () => {
    const json = JSON.stringify(trials);
    expect(json).not.toMatch(/"contacts"|"email"|"phone"/);
    expect(json).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/); // no email addresses anywhere
  });

  it("flags every UNKNOWN-status trial as unverified and keeps its last known status", () => {
    const unknown = trials.filter((t) => t.status === "UNKNOWN");
    expect(unknown.length).toBeGreaterThan(0);
    for (const t of unknown) {
      expect(t.flags).toContain("status_unverified");
      expect(t.statusGroup).toBe("unverified");
    }
    for (const t of trials.filter((t) => t.status !== "UNKNOWN")) expect(t.lastKnownStatus).toBeNull();
  });

  it("produces a stable content hash (same input → same hash)", () => {
    const again = fixture.studies.map(normalizeStudy);
    expect(again.map((r) => r.ok && r.trial.source.rawSha256)).toEqual(
      results.map((r) => r.ok && r.trial.source.rawSha256),
    );
  });
});

describe("normalizeStudy — edge cases", () => {
  it("keeps month-precision and estimated dates explicit, and flags them", () => {
    const t = ok(rawStudy({ status: { startDateStruct: { date: "2027-03", type: "ESTIMATED" } } }));
    expect(t.dates.start).toEqual({ date: "2027-03", precision: "month", kind: "estimated" });
    expect(t.flags).toEqual(expect.arrayContaining(["start_date_estimated", "dates_month_precision"]));
  });

  it("treats missing enrollment as null (unknown), never 0", () => {
    const t = ok(rawStudy());
    expect(t.enrollment).toEqual({ count: null, kind: null });
    expect(t.flags).toContain("enrollment_missing");
  });

  it("keeps a real enrollment of 0 (e.g. withdrawn before enrolling) as 0", () => {
    const t = ok(rawStudy({ design: { enrollmentInfo: { count: 0, type: "ACTUAL" } } }));
    expect(t.enrollment).toEqual({ count: 0, kind: "actual" });
    expect(t.flags).not.toContain("enrollment_missing");
  });

  it("groups combined phases into their own bucket, in clinical order", () => {
    const t = ok(rawStudy({ design: { phases: ["PHASE2", "PHASE1", "PHASE1"] } }));
    expect(t.phases).toEqual(["PHASE1", "PHASE2"]);
    expect(t.phaseGroup).toBe("1_2");
  });

  it("distinguishes 'not applicable' from 'unspecified' phase", () => {
    expect(ok(rawStudy({ design: { phases: ["NA"] } })).phaseGroup).toBe("not_applicable");
    expect(ok(rawStudy({ design: { phases: [] } })).phaseGroup).toBe("unspecified");
  });

  it("trims text and turns empty strings into null", () => {
    const t = ok(rawStudy({ status: { whyStopped: "   " } }));
    expect(t.title).toBe("A test trial");
    expect(t.whyStopped).toBeNull();
  });

  it("quarantines (does not guess at) an unrecognized upstream status", () => {
    const r = normalizeStudy(rawStudy({ status: { overallStatus: "PAUSED_FOR_REASONS" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.stage).toBe("raw");
      expect(r.id).toBe("NCT00000001");
      expect(r.errors.join()).toMatch(/overallStatus/);
    }
  });

  it("rejects a malformed NCT id at the output contract", () => {
    const raw = rawStudy();
    raw.protocolSection.identificationModule.nctId = "NCT123";
    const r = normalizeStudy(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.stage).toBe("normalized");
  });

  it("is insensitive to upstream key order when hashing", () => {
    const a = rawStudy();
    const b = { hasResults: false, protocolSection: { ...a.protocolSection } };
    expect(ok(a).source.rawSha256).toBe(ok(b).source.rawSha256);
  });
});
