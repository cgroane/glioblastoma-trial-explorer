import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the BUILT static site (`out/`), served like CloudFront serves it (e2e/static-server.mjs)
 * — the same files, no Next.js runtime. Run after `npm run build`:  npm run test:e2e -w @gte/web
 */
const PORT = 4173;
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "mobile", use: devices["Pixel 7"] }, // filters collapse behind a button; layout is single-column
  ],
  webServer: {
    command: `node e2e/static-server.mjs out ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !CI,
  },
});
