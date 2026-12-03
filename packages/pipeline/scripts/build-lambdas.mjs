/**
 * Bundle each Lambda into a single ESM file with esbuild: dist/lambda/<name>/index.mjs.
 * Terraform zips these directories (infra/modules/pipeline). Run before `terraform plan/apply`.
 *
 * The AWS SDK is bundled rather than taken from the Lambda runtime, so production runs exactly the SDK
 * version the tests ran against (the runtime's copy changes on AWS's schedule, not ours).
 */
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lambdas = ["sync", "publish"];

await rm(join(root, "dist/lambda"), { recursive: true, force: true });
for (const name of lambdas) {
  const result = await build({
    entryPoints: [join(root, `src/lambda/${name}.ts`)],
    outfile: join(root, `dist/lambda/${name}/index.mjs`),
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    minify: true,
    sourcemap: "linked",
    metafile: true,
    // Some CJS dependencies call require(); give ESM output a working require.
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
    logLevel: "warning",
  });
  const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  console.log(`${name}: ${(bytes / 1024).toFixed(0)} KB`);
}
