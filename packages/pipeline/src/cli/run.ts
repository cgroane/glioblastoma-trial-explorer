import { ConfigError } from "@gte/shared";

/** Run a CLI entry point: readable errors, non-zero exit code on failure (so CI steps fail properly). */
export async function runCli(main: () => Promise<number | undefined>): Promise<void> {
  try {
    const code = await main();
    process.exitCode = typeof code === "number" ? code : 0;
  } catch (err) {
    if (err instanceof ConfigError) console.error(err.message);
    else console.error(err);
    process.exitCode = 1;
  }
}
