/**
 * npm run export [-- --force] — publish a snapshot from DynamoDB. Exit 1 if refused by a guard.
 * --force bypasses the record-count drop guard; it's for deliberate operator action only.
 */
import { GLOSSARY, loadConfig } from "@gte/shared";
import { buildContext } from "../context.ts";
import { DATASET_DESCRIPTION } from "../ctgov/query.ts";
import { runExport } from "../export/export.ts";
import { loadOverrides } from "../export/overrides.ts";
import { jsonLogger } from "../util.ts";
import { runCli } from "./run.ts";

await runCli(async () => {
  const ctx = buildContext(loadConfig(process.env));
  const result = await runExport({
    repo: ctx.repo,
    siteStore: ctx.siteStore,
    env: ctx.config.APP_ENV,
    query: DATASET_DESCRIPTION,
    overrides: await loadOverrides(),
    glossary: GLOSSARY,
    maxDropPct: ctx.config.PUBLISH_MAX_DROP_PCT,
    force: process.argv.includes("--force"),
    log: jsonLogger({ env: ctx.config.APP_ENV, job: "export" }),
  });
  return result.status === "refused" ? 1 : 0;
});
