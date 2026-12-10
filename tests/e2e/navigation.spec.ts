import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers/sign-in";

const TABS = [
  { path: "/", name: "Today" },
  { path: "/week", name: "Week" },
  { path: "/areas", name: "Areas" },
  { path: "/inbox", name: "Inbox" },
  { path: "/me", name: "Me" },
] as const;

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test("every tab renders and marks itself current", async ({ page }) => {
  await signIn(page);
  const errors = collectPageErrors(page);
  // By role and name, not position: on mobile the same links are the bottom bar.
  const tabs = page.getByRole("navigation", { name: "Orbit" });
  for (const { path, name } of TABS) {
    await tabs.getByRole("link", { name }).click();
    await expect(page).toHaveURL(path);
    await expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }
  expect(errors).toEqual([]);
});

test("skip link moves focus to the main content", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard flow is verified on desktop");
  await signIn(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("unknown routes show the not-found page", async ({ page }) => {
  await page.goto("/does-not-exist");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("an unknown settings section shows not-found content", async ({ page }) => {
  await signIn(page);
  // The status may already be streamed as 200, so assert the content.
  await page.goto("/settings/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("an area that isn't yours shows not-found content", async ({ page }) => {
  await signIn(page);
  await page.goto(`/areas/${crypto.randomUUID()}`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
