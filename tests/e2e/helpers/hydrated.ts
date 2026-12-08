import { expect, type Page } from "@playwright/test";

/**
 * Waits until React has hydrated the calendar's day columns and run the effects after it (the
 * timeline's first scroll). A press before that can land on a block that the scroll then moves.
 */
export async function calendarHydrated(page: Page) {
  // shortcut: reads React's internal `__reactProps$` key; switch to a visible signal if one is added.
  await expect
    .poll(() =>
      page
        .locator("[data-day]")
        .first()
        .evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))),
    )
    .toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
}
