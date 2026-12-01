import { z } from "zod";

/**
 * Runtime configuration for pipeline processes (CLI locally, Lambda in AWS). One schema for every
 * environment; parsed once at startup. A missing or contradictory value fails immediately with a readable
 * message — never halfway through a sync.
 *
 * Environment-specific guardrails live here too, so a mistake can't silently cross environments:
 *  - staging/prod may not point at a local DynamoDB endpoint or read from fixtures
 *  - dev must use a local data directory instead of S3 buckets
 */

const Base = z.object({
  APP_ENV: z.enum(["dev", "staging", "prod"]),
  AWS_REGION: z.string().min(1),
  TRIALS_TABLE: z.string().regex(/^gte-(dev|staging|prod)-trials$/, "expected gte-<env>-trials"),
  DYNAMODB_ENDPOINT: z.url().optional(),
  SYNC_SOURCE: z.enum(["fixtures", "live"]).default("live"),
  LOCAL_DATA_DIR: z.string().optional(),
  RAW_BUCKET: z.string().optional(),
  SITE_BUCKET: z.string().optional(),
  PUBLISH_MAX_DROP_PCT: z.coerce.number().min(0).max(100).default(20),
});

export const Config = Base.superRefine((c, ctx) => {
  const issue = (path: keyof typeof c, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });

  if (!c.TRIALS_TABLE.startsWith(`gte-${c.APP_ENV}-`)) {
    issue("TRIALS_TABLE", `table ${c.TRIALS_TABLE} does not belong to APP_ENV=${c.APP_ENV}`);
  }
  if (c.APP_ENV === "dev") {
    if (!c.LOCAL_DATA_DIR) issue("LOCAL_DATA_DIR", "required in dev");
  } else {
    if (c.DYNAMODB_ENDPOINT) issue("DYNAMODB_ENDPOINT", `must not be set in ${c.APP_ENV}`);
    if (c.SYNC_SOURCE !== "live") issue("SYNC_SOURCE", `${c.APP_ENV} must sync from the live API`);
    if (!c.RAW_BUCKET) issue("RAW_BUCKET", `required in ${c.APP_ENV}`);
    if (!c.SITE_BUCKET) issue("SITE_BUCKET", `required in ${c.APP_ENV}`);
  }
});
export type Config = z.infer<typeof Config>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

/**
 * Parse config from an env-like object (pass `process.env` in Node/Lambda). Takes it as a parameter rather than
 * reading globals so this module stays browser-safe and trivially testable. Throws ConfigError listing every problem.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = Config.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
