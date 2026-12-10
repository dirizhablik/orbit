import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers/sign-in";

const PATHS = ["/sign-in", "/", "/areas", "/me", "/settings/privacy"] as const;

for (const path of PATHS) {
  test(`${path} has no WCAG 2.2 A/AA violations`, async ({ page }) => {
    if (path === "/sign-in") await page.goto(path);
    else {
      await signIn(page);
      await page.goto(path);
    }
    await expect(page.locator("h1")).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => ({
        id: v.id,
        targets: v.nodes.map((n) => n.target.join(" ")),
      })),
    ).toEqual([]);
  });
}
