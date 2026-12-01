import { GLOSSARY, Manifest, SnapshotIndex, Trial } from "@gte/shared";
import { afterAll, describe, expect, it } from "vitest";
import { staticSource } from "../sync/source.ts";
import { runSync } from "../sync/sync.ts";
import { createTestTable, fixtureStudies, MemoryBlobStore } from "../testkit.ts";
import { CACHE, type ExportOptions, MANIFEST_KEY, runExport } from "./export.ts";

const tables: Array<{ drop: () => Promise<void> }> = [];
afterAll(async () => {
  await Promise.all(tables.map((t) => t.drop()));
});

async function synced(studies = fixtureStudies()) {
  const t = await createTestTable();
  tables.push(t);
  const run = await runSync({ repo: t.repo, rawStore: new MemoryBlobStore(), source: staticSource(studies) });
  expect(run.status).toBe("succeeded");
  return { ...t, studies, siteStore: new MemoryBlobStore() };
}

const opts = (ctx: Awaited<ReturnType<typeof synced>>, over: Partial<ExportOptions> = {}): ExportOptions => ({
  repo: ctx.repo,
  siteStore: ctx.siteStore,
  env: "dev",
  query: "test query",
  overrides: [],
  glossary: GLOSSARY,
  maxDropPct: 20,
  ...over,
});

describe("runExport (DynamoDB Local)", () => {
  it("publishes a valid snapshot: index, one file per trial, glossary, then the manifest", async () => {
    const ctx = await synced();
    const result = await runExport(opts(ctx));
    expect(result.status).toBe("published");

    const manifest = Manifest.parse(JSON.parse((await ctx.siteStore.get(MANIFEST_KEY))!));
    const index = SnapshotIndex.parse(JSON.parse((await ctx.siteStore.get(`data/${manifest.paths.index}`))!));
    expect(index.trials.length).toBe(ctx.studies.length);
    expect(manifest.counts.trials).toBe(ctx.studies.length);

    // Every summary in the index has a matching, valid detail file — list and detail can't disagree.
    for (const s of index.trials) {
      const detail = await ctx.siteStore.get(`data/${manifest.paths.trialTemplate.replace("{id}", s.id)}`);
      expect(Trial.parse(JSON.parse(detail!)).title).toBe(s.title);
    }
  });

  it("writes the manifest LAST, so readers never see a pointer to a half-uploaded snapshot", async () => {
    const ctx = await synced();
    await runExport(opts(ctx));
    expect(ctx.siteStore.writes.at(-1)).toBe(MANIFEST_KEY);
    expect(ctx.siteStore.writes.filter((k) => k === MANIFEST_KEY)).toHaveLength(1);
  });

  it("sets long-lived caching on immutable snapshot files and short caching on the manifest", async () => {
    const ctx = await synced();
    await runExport(opts(ctx));
    for (const [key, { opts: o }] of ctx.siteStore.objects) {
      expect(o.cacheControl).toBe(key === MANIFEST_KEY ? CACHE.manifest : CACHE.immutable);
    }
  });

  it("skips publishing when content hasn't changed (no pointless rebuilds)", async () => {
    const ctx = await synced();
    await runExport(opts(ctx));
    const writes = ctx.siteStore.writes.length;
    expect((await runExport(opts(ctx))).status).toBe("unchanged");
    expect(ctx.siteStore.writes.length).toBe(writes);
  });

  it("refuses a large drop in trial count unless forced", async () => {
    const ctx = await synced();
    await runExport(opts(ctx));
    // Allow the sync guard so we can simulate a big upstream drop reaching the database.
    await runSync({
      repo: ctx.repo,
      rawStore: new MemoryBlobStore(),
      source: staticSource(ctx.studies.slice(0, 60)),
      maxCohortDropPct: 100,
    });

    const refused = await runExport(opts(ctx));
    expect(refused).toMatchObject({ status: "refused" });
    expect(refused.status === "refused" && refused.reason).toMatch(/drop/);

    expect((await runExport(opts(ctx, { force: true }))).status).toBe("published");
  });

  it("excludes trials that left the cohort", async () => {
    const ctx = await synced();
    await runSync({
      repo: ctx.repo,
      rawStore: new MemoryBlobStore(),
      source: staticSource(ctx.studies.slice(1)),
    });
    const result = await runExport(opts(ctx));
    expect(result.status === "published" && result.manifest.counts.trials).toBe(ctx.studies.length - 1);
  });

  it("applies curator overrides and marks them transparently", async () => {
    const ctx = await synced();
    const id = ctx.studies[0]!.protocolSection.identificationModule.nctId as string;
    const result = await runExport(
      opts(ctx, {
        overrides: [{ id, patch: { summary: "Curated." }, note: "why", author: "me", date: "2026-12-01" }],
      }),
    );
    if (result.status !== "published") throw new Error(result.status);
    const detail = Trial.parse(
      JSON.parse(
        (await ctx.siteStore.get(`data/${result.manifest.paths.trialTemplate.replace("{id}", id)}`))!,
      ),
    );
    expect(detail.summary).toBe("Curated.");
    expect(detail.curation.overriddenFields).toEqual(["summary"]);
  });

  it("refuses to publish when there has never been a successful sync", async () => {
    const t = await createTestTable();
    tables.push(t);
    const result = await runExport(opts({ ...t, studies: [], siteStore: new MemoryBlobStore() }));
    expect(result.status).toBe("refused");
  });
});
