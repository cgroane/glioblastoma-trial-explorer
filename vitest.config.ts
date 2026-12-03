import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Unit tests run everywhere. Integration tests (*.int.test.ts) need `npm run local:up`
    // and are selected explicitly in CI with `vitest run --project integration`.
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
          exclude: ["**/*.int.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["packages/*/src/**/*.int.test.ts"],
          // Real I/O against DynamoDB Local: whole-cohort syncs take a few seconds.
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
