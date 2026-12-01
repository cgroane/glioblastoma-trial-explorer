import { createHash } from "node:crypto";

/**
 * Canonical JSON: object keys sorted recursively, so the same data always serializes to the same bytes
 * regardless of the key order upstream happened to send. That makes the hash a reliable change detector —
 * we only write to DynamoDB (and so only emit Stream events) when the content actually changed.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}
