/** npm run sync — fetch (fixtures or live), normalize, and write changes to DynamoDB. Exit 1 if the run failed. */
import { loadConfig } from "@gte/shared";
import { buildContext } from "../context.ts";
import { runSync } from "../sync/sync.ts";
import { jsonLogger } from "../util.ts";
import { runCli } from "./run.ts";

await runCli(async () => {
  const ctx = buildContext(loadConfig(process.env));
  const run = await runSync({
    repo: ctx.repo,
    rawStore: ctx.rawStore,
    source: ctx.source,
    log: jsonLogger({ env: ctx.config.APP_ENV, job: "sync" }),
  });
  return run.status === "succeeded" ? 0 : 1;
});
