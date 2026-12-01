import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client } from "@aws-sdk/client-s3";
import type { Config } from "@gte/shared";
import { createDynamoClients } from "./db/client.ts";
import { TrialRepository } from "./db/repository.ts";
import { type BlobStore, FsBlobStore, S3BlobStore } from "./storage.ts";
import { fixtureSource, liveSource, type StudySource } from "./sync/source.ts";

/** Repo root, so relative paths (LOCAL_DATA_DIR) mean the same thing whichever directory npm runs a script from. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * Composition root: the only place that knows which concrete implementations an environment uses.
 * dev → DynamoDB Local + local filesystem; staging/prod → AWS DynamoDB + S3 (credentials from the IAM role).
 * Everything else receives interfaces, which is what makes it testable and environment-agnostic.
 */
export function buildContext(config: Config) {
  const { raw: dynamo, doc } = createDynamoClients({
    region: config.AWS_REGION,
    endpoint: config.DYNAMODB_ENDPOINT,
  });
  const repo = new TrialRepository(doc, config.TRIALS_TABLE);

  let rawStore: BlobStore;
  let siteStore: BlobStore;
  if (config.APP_ENV === "dev") {
    const configured = config.LOCAL_DATA_DIR ?? ".data";
    const dir = isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured);
    rawStore = new FsBlobStore(join(dir, "raw"));
    siteStore = new FsBlobStore(join(dir, "site"));
  } else {
    // Config validation guarantees both buckets exist outside dev.
    const s3 = new S3Client({ region: config.AWS_REGION });
    rawStore = new S3BlobStore(s3, config.RAW_BUCKET as string);
    siteStore = new S3BlobStore(s3, config.SITE_BUCKET as string);
  }

  const source: StudySource = config.SYNC_SOURCE === "fixtures" ? fixtureSource() : liveSource();
  return { config, dynamo, repo, rawStore, siteStore, source };
}
export type Context = ReturnType<typeof buildContext>;
