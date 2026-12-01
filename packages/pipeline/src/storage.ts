import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { GetObjectCommand, NoSuchKey, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

/**
 * Object storage behind one interface: local filesystem in dev, S3 in staging/prod. The pipeline code is
 * identical in both; only the wiring (cli/context.ts) differs.
 */
export interface PutOptions {
  contentType: string;
  cacheControl?: string;
}

export interface BlobStore {
  put(key: string, body: string, opts: PutOptions): Promise<void>;
  /** Returns null when the object doesn't exist (vs throwing for real errors). */
  get(key: string): Promise<string | null>;
  readonly description: string;
}

export class FsBlobStore implements BlobStore {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  get description() {
    return `file://${this.root}`;
  }

  private path(key: string): string {
    const p = resolve(join(this.root, key));
    // Keys come from our own code, but path traversal checks are cheap insurance.
    if (!p.startsWith(this.root + sep)) throw new Error(`key escapes store root: ${key}`);
    return p;
  }

  async put(key: string, body: string): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async get(key: string): Promise<string | null> {
    try {
      return await readFile(this.path(key), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }
}

export class S3BlobStore implements BlobStore {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {}
  get description() {
    return `s3://${this.bucket}`;
  }

  async put(key: string, body: string, opts: PutOptions): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: opts.contentType,
        CacheControl: opts.cacheControl,
      }),
    );
  }

  async get(key: string): Promise<string | null> {
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return (await res.Body?.transformToString()) ?? null;
    } catch (err) {
      if (err instanceof NoSuchKey) return null;
      throw err;
    }
  }
}
