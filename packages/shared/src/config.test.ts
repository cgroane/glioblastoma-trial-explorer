import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.ts";

const dev = {
  APP_ENV: "dev",
  AWS_REGION: "us-east-1",
  TRIALS_TABLE: "gte-dev-trials",
  DYNAMODB_ENDPOINT: "http://localhost:8000",
  SYNC_SOURCE: "fixtures",
  LOCAL_DATA_DIR: ".data",
};
const prod = {
  APP_ENV: "prod",
  AWS_REGION: "us-east-1",
  TRIALS_TABLE: "gte-prod-trials",
  SYNC_SOURCE: "live",
  RAW_BUCKET: "gte-prod-raw",
  SITE_BUCKET: "gte-prod-site",
};

describe("loadConfig", () => {
  it("accepts a valid dev config and applies defaults", () => {
    expect(loadConfig(dev)).toMatchObject({ APP_ENV: "dev", PUBLISH_MAX_DROP_PCT: 20 });
  });

  it("accepts a valid prod config", () => {
    expect(loadConfig(prod).APP_ENV).toBe("prod");
  });

  it("refuses a table that belongs to another environment", () => {
    expect(() => loadConfig({ ...prod, TRIALS_TABLE: "gte-staging-trials" })).toThrow(/does not belong/);
  });

  it("refuses to let prod point at a local endpoint or read fixtures", () => {
    const run = () =>
      loadConfig({ ...prod, DYNAMODB_ENDPOINT: "http://localhost:8000", SYNC_SOURCE: "fixtures" });
    expect(run).toThrow(ConfigError);
    expect(run).toThrow(/DYNAMODB_ENDPOINT[\s\S]*SYNC_SOURCE/); // reports every problem at once
  });

  it("requires buckets outside dev", () => {
    const { RAW_BUCKET: _r, SITE_BUCKET: _s, ...noBuckets } = prod;
    expect(() => loadConfig(noBuckets)).toThrow(/RAW_BUCKET[\s\S]*SITE_BUCKET/);
  });

  it("names missing variables instead of failing later", () => {
    expect(() => loadConfig({})).toThrow(/APP_ENV/);
  });
});
