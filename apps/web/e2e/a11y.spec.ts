import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Automated accessibility check (axe-core, WCAG 2.2 A/AA rules) on every page type, in light AND dark mode —
 * dark mode has its own color steps, so its contrast is checked separately. Automated rules catch roughly a
 * third of real issues; keyboard and screen-reader behavior are covered by design (see the components).
 */
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const path of ["/", "/glossary/", "/about/", "TRIAL"]) {
      test(`no WCAG violations: ${path === "TRIAL" ? "a trial page" : path}`, async ({ page }) => {
        if (path === "TRIAL") {
          await page.goto("/");
          await page.locator("main article h3 a").first().click();
          await expect(page).toHaveURL(/\/trials\//);
        } else {
          await page.goto(path);
        }
        if (path === "/") await expect(page.locator("li[aria-posinset]").first()).toBeVisible(); // data loaded

        const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
        // Readable failure: rule, impact and where — not a 2,000-line JSON dump.
        const summary = violations.map(
          (v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
        );
        expect(summary).toEqual([]);
      });
    }
  });
}
