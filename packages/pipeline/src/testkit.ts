/**
 * Test helpers (not used in production code).
 */
import { randomUUID } from "node:crypto";
import type { Trial } from "@gte/shared";
import fixture from "../fixtures/ctgov/studies.json" with { type: "json" };
import { createDynamoClients } from "./db/client.ts";
import { TrialRepository } from "./db/repository.ts";
import { dropTable, ensureTable } from "./db/table.ts";
import { normalizeStudy } from "./normalize/normalize.ts";
import type { BlobStore, PutOptions } from "./storage.ts";

export const FIXTURE_RECORDED_AT = fixture.recordedAt;

/** Deep copies, so tests can mutate freely. */
export function fixtureStudies(): Array<{ protocolSection: Record<string, any> } & Record<string, any>> {
  return structuredClone(fixture.studies) as never;
}

export function fixtureTrial(index = 0): Trial {
  const r = normalizeStudy(fixture.studies[index]);
  if (!r.ok) throw new Error("fixture study failed to normalize");
  return r.trial;
}

/** A throwaway table on DynamoDB Local; drop it in afterAll. */
export async function createTestTable() {
  const endpoint = process.env.DYNAMODB_ENDPOINT ?? "http://localhost:8000";
  const { raw, doc } = createDynamoClients({ region: "us-east-1", endpoint });
  const name = `gte-test-${randomUUID().slice(0, 8)}`;
  await ensureTable(raw, name);
  return {
    name,
    doc,
    repo: new TrialRepository(doc, name),
    drop: () => dropTable(raw, name),
  };
}

/** In-memory BlobStore that also records write order and options (to assert publish ordering/caching). */
export class MemoryBlobStore implements BlobStore {
  readonly objects = new Map<string, { body: string; opts: PutOptions }>();
  readonly writes: string[] = [];
  readonly description = "memory://";
  async put(key: string, body: string, opts: PutOptions) {
    this.objects.set(key, { body, opts });
    this.writes.push(key);
  }
  async get(key: string) {
    return this.objects.get(key)?.body ?? null;
  }
}
