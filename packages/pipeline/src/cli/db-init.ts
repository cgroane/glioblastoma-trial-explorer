/**
 * Create the local DynamoDB table (dev only). In staging/prod the table is owned by Terraform — creating it
 * from application code there would fork the source of truth for infrastructure, so this refuses.
 */
import { loadConfig } from "@gte/shared";
import { createDynamoClients } from "../db/client.ts";
import { ensureTable } from "../db/table.ts";
import { runCli } from "./run.ts";

await runCli(async () => {
  const config = loadConfig(process.env);
  if (config.APP_ENV !== "dev" || !config.DYNAMODB_ENDPOINT) {
    throw new Error("db:init only runs against DynamoDB Local in dev. AWS tables are managed by Terraform.");
  }
  const { raw } = createDynamoClients({ region: config.AWS_REGION, endpoint: config.DYNAMODB_ENDPOINT });
  const result = await ensureTable(raw, config.TRIALS_TABLE);
  console.log(`${config.TRIALS_TABLE}: ${result} (${config.DYNAMODB_ENDPOINT})`);
  return 0;
});
