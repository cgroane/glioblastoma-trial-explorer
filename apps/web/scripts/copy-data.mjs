/**
 * Copy the CURRENT published snapshot into public/data so that:
 *   1. pages can read it at build time (static generation), and
 *   2. the same files ship with the site (/data/manifest.json etc.) — the published data files ARE the API.
 *
 * Source: $SNAPSHOT_DIR, or the local pipeline output (.data/site/data). In CI, the deploy job downloads the
 * target environment's snapshot from S3 first. Only the snapshot the manifest points at is copied.
 */
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(process.env.SNAPSHOT_DIR ?? join(here, "../../../.data/site/data"));
const dest = join(here, "../public/data");

try {
  await access(join(src, "manifest.json"));
} catch {
  console.error(
    `\nNo published snapshot at ${src}.\n` +
      "Create one locally with:  npm run local:up && npm run seed\n" +
      "or point SNAPSHOT_DIR at a downloaded snapshot.\n",
  );
  process.exit(1);
}

const manifestText = await readFile(join(src, "manifest.json"), "utf8");
const { snapshotId } = JSON.parse(manifestText);
await rm(dest, { recursive: true, force: true });
await mkdir(join(dest, "snapshots"), { recursive: true });
await cp(join(src, "snapshots", snapshotId), join(dest, "snapshots", snapshotId), { recursive: true });
await writeFile(join(dest, "manifest.json"), manifestText);
console.log(`Copied snapshot ${snapshotId} → public/data`);
