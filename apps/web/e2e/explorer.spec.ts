import { expect, type Page, test } from "@playwright/test";

const status = (page: Page) => page.locator('p[aria-live="polite"]');
const total = async (page: Page) => {
  await expect(status(page)).toHaveText(/^Showing ([\d,]+) of \1 trials$/); // full list loaded, no filters
  return Number(((await status(page).textContent()) ?? "").match(/of ([\d,]+)/)?.[1]?.replace(/,/g, ""));
};
/** On narrow screens the filter panel is collapsed behind a button. */
async function openFilters(page: Page) {
  const toggle = page.getByRole("button", { name: /^Show filters/ });
  if (await toggle.isVisible()) await toggle.click();
}

test("a chart cell filters the list, and the URL reproduces the view", async ({ page, browser }) => {
  await page.goto("/");
  await total(page);

  const cell = page.locator("button.matrix-cell").first();
  const n = Number((await cell.getAttribute("aria-label"))?.match(/: (\d+) trials?/)?.[1]);
  expect(n).toBeGreaterThan(0);
  await cell.click();
  await expect(status(page)).toHaveText(new RegExp(`^Showing ${n} of `));
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/[?&]status=/);

  // A shared link opens the same view (filters are applied after the data loads).
  const shared = await browser.newPage();
  await shared.goto(page.url());
  await expect(status(shared)).toHaveText(new RegExp(`^Showing ${n} of `));
  await shared.close();
});

test("search narrows the list; no matches offers a way back", async ({ page }) => {
  await page.goto("/");
  const all = await total(page);
  await openFilters(page);

  await page.getByLabel("Search").fill("zzqx-no-such-trial");
  await expect(page.getByText("No trials match all of these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear all filters" }).click();
  await expect(status(page)).toHaveText(new RegExp(`^Showing ${all.toLocaleString("en-US")} of`));
});

test("the virtualized list reaches every trial", async ({ page }) => {
  await page.goto("/");
  const all = await total(page);
  // Only a window of cards is in the DOM, each labelled with its position in the full list.
  const rendered = page.locator("li[aria-posinset]");
  expect(await rendered.count()).toBeLessThan(Math.max(all, 40));
  await expect(rendered.first()).toHaveAttribute("aria-setsize", String(all));

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(rendered.last()).toHaveAttribute("aria-posinset", String(all));
});

test("a trial card opens its detail page", async ({ page }) => {
  await page.goto("/");
  await total(page);
  const link = page.locator("li[aria-posinset] h3 a").first();
  const title = ((await link.textContent()) ?? "").trim();
  await link.click();
  await expect(page).toHaveURL(/\/trials\/NCT\d{8}\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
});

test("works without JavaScript: the first page of trials is in the HTML", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main article").first()).toBeVisible();
  expect(await page.locator("main article").count()).toBeLessThanOrEqual(25);
  await context.close();
});

test("unknown trials are a 404, not an empty page", async ({ page }) => {
  const res = await page.goto("/trials/NCT00000000/");
  expect(res?.status()).toBe(404);
});
