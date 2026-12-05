import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { normalizeStudy } from "../normalize/normalize.ts";
import { createTestTable, FIXTURE_RECORDED_AT, fixtureStudies, MemoryBlobStore } from "../testkit.ts";
import { staticSource } from "./source.ts";
import { runSync } from "./sync.ts";

/**
 * Real sync against DynamoDB Local (npm run local:up). Each test gets a fresh table so they're independent.
 */
const tables: Array<{ drop: () => Promise<void> }> = [];
afterAll(async () => {
  await Promise.all(tables.map((t) => t.drop()));
});

async function setup() {
  const t = await createTestTable();
  tables.push(t);
  return { ...t, rawStore: new MemoryBlobStore() };
}

const idOf = (s: ReturnType<typeof fixtureStudies>[number]) =>
  s.protocolSection.identificationModule.nctId as string;

describe("runSync (DynamoDB Local)", () => {
  let studies: ReturnType<typeof fixtureStudies>;
  beforeEach(() => {
    studies = fixtureStudies();
  });

  it("first run adds every trial, stores raw payloads and records the run", async () => {
    const { repo, rawStore } = await setup();
    const run = await runSync({ repo, rawStore, source: staticSource(studies, FIXTURE_RECORDED_AT) });

    expect(run.status).toBe("succeeded");
    expect(run.counts).toMatchObject({ fetched: studies.length, added: studies.length, quarantined: 0 });
    expect(run.fetchedAt).toBe(FIXTURE_RECORDED_AT);
    expect((await repo.listTrials()).length).toBe(studies.length);
    expect(rawStore.objects.size).toBe(studies.length);
    expect((await repo.latestSuccessfulRun())?.runId).toBe(run.runId);

    const history = await repo.getHistory(idOf(studies[0]!));
    expect(history.map((h) => h.kind)).toEqual(["added"]);
  });

  it("is idempotent: re-running with the same data writes nothing", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });
    const second = await runSync({ repo, rawStore, source: staticSource(studies) });

    expect(second.counts).toMatchObject({ unchanged: studies.length, added: 0, updated: 0 });
    expect((await repo.getHistory(idOf(studies[0]!))).length).toBe(1);
  });

  it("records a field-level history entry when the registry changes a trial", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });

    const target = studies.find((s) => s.protocolSection.statusModule.overallStatus === "RECRUITING")!;
    target.protocolSection.statusModule.overallStatus = "ACTIVE_NOT_RECRUITING";
    const run = await runSync({ repo, rawStore, source: staticSource(studies) });

    expect(run.counts).toMatchObject({ updated: 1, unchanged: studies.length - 1 });
    const history = await repo.getHistory(idOf(target));
    expect(history.map((h) => h.kind)).toEqual(["added", "updated"]);
    expect(history[1]?.fields).toContainEqual({
      field: "status",
      from: "RECRUITING",
      to: "ACTIVE_NOT_RECRUITING",
    });
    expect(rawStore.objects.size).toBe(studies.length + 1); // old raw payload kept, new one added
  });

  it("soft-deletes trials that leave the cohort and restores them when they return", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });
    const [gone, ...rest] = studies;

    const leftRun = await runSync({ repo, rawStore, source: staticSource(rest) });
    expect(leftRun.counts?.leftCohort).toBe(1);
    const stored = (await repo.listTrials()).find((t) => t.id === idOf(gone!));
    expect(stored?.inCohort).toBe(false); // kept, with history — not deleted

    const backRun = await runSync({ repo, rawStore, source: staticSource(studies) });
    expect(backRun.counts?.rejoined).toBe(1);
    expect((await repo.getHistory(idOf(gone!))).map((h) => h.kind)).toEqual([
      "added",
      "left_cohort",
      "rejoined",
    ]);
  });

  it("quarantines an invalid record but keeps syncing the rest", async () => {
    const { repo, rawStore } = await setup();
    studies[0]!.protocolSection.statusModule.overallStatus = "SOMETHING_NEW";
    const run = await runSync({ repo, rawStore, source: staticSource(studies) });

    expect(run.status).toBe("succeeded");
    expect(run.counts).toMatchObject({ quarantined: 1, added: studies.length - 1 });
    expect(run.quarantined[0]).toMatchObject({ id: idOf(studies[0]!), stage: "raw" });
  });

  it("keeps a stored trial in the cohort when it comes back invalid (quarantined ≠ left)", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });

    studies[0]!.protocolSection.statusModule.overallStatus = "SOMETHING_NEW";
    const run = await runSync({ repo, rawStore, source: staticSource(studies) });

    expect(run.counts).toMatchObject({ quarantined: 1, leftCohort: 0 });
    const stored = (await repo.listTrials()).find((t) => t.id === idOf(studies[0]!));
    expect(stored?.inCohort).toBe(true); // last good version stays live
    expect((await repo.getHistory(idOf(studies[0]!))).map((h) => h.kind)).toEqual(["added"]);
  });

  it("skips cohort removals for a run in which a record had no readable id", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });
    const [gone, unreadable, ...rest] = studies;
    const goneId = idOf(gone!);
    (unreadable!.protocolSection.identificationModule as { nctId?: unknown }).nctId = undefined;

    // `gone` is missing, but so is a trial we can't identify — it might be `gone`, so remove nothing.
    const unsure = await runSync({ repo, rawStore, source: staticSource([unreadable!, ...rest]) });
    expect(unsure.counts).toMatchObject({ quarantined: 1, leftCohort: 0 });
    expect((await repo.listTrials()).find((t) => t.id === goneId)?.inCohort).toBe(true);

    // The next clean run resolves it.
    const clean = await runSync({ repo, rawStore, source: staticSource(rest) });
    expect(clean.counts?.leftCohort).toBe(2); // `gone`, and the trial that was unreadable
    expect((await repo.listTrials()).find((t) => t.id === goneId)?.inCohort).toBe(false);
  });

  it("quarantines a record too large for DynamoDB instead of failing the batch", async () => {
    const { repo, rawStore } = await setup();
    studies[0]!.protocolSection.eligibilityModule.eligibilityCriteria = "x".repeat(400_000);
    const run = await runSync({ repo, rawStore, source: staticSource(studies) });

    expect(run.status).toBe("succeeded");
    expect(run.quarantined[0]).toMatchObject({ id: idOf(studies[0]!), stage: "storage" });
  });

  describe("guards — abort with no writes when the input looks wrong", () => {
    it("aborts when the source returns nothing", async () => {
      const { repo, rawStore } = await setup();
      const run = await runSync({ repo, rawStore, source: staticSource([]) });
      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/0 studies/);
    });

    it("aborts when too many records fail validation (upstream format changed?)", async () => {
      const { repo, rawStore } = await setup();
      for (const s of studies.slice(0, 40)) s.protocolSection.statusModule.overallStatus = "RENAMED_STATUS";
      const run = await runSync({ repo, rawStore, source: staticSource(studies) });

      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/failed validation/);
      expect(await repo.listTrials()).toEqual([]); // nothing written
    });

    it("aborts when too much of the cohort would disappear at once", async () => {
      const { repo, rawStore } = await setup();
      await runSync({ repo, rawStore, source: staticSource(studies) });
      const run = await runSync({ repo, rawStore, source: staticSource(studies.slice(0, 50)) });

      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/would leave the cohort/);
      expect((await repo.listTrials()).every((t) => t.inCohort)).toBe(true); // nothing soft-deleted
    });
  });

  it("optimistic locking: a write based on a stale read is rejected, not applied", async () => {
    const { repo, rawStore } = await setup();
    await runSync({ repo, rawStore, source: staticSource(studies) });
    const r = normalizeStudy(studies[0]);
    if (!r.ok) throw new Error("unreachable");

    const outcome = await repo.writeTrial({
      trial: r.trial,
      contentKey: "new:v1",
      normalizerVersion: 1,
      expectedContentKey: "something-else-we-read-earlier:v1",
      firstSeenAt: new Date().toISOString(),
      at: new Date().toISOString(),
      runId: "concurrent-run",
      change: { kind: "updated", fields: [] },
    });
    expect(outcome).toBe("conflict");
    expect((await repo.getHistory(r.trial.id)).length).toBe(1); // the CHANGE item rolled back with it
  });
});
