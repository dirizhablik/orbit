import { expect, test, type Page } from "@playwright/test";

const ROUTES = [
  { path: "/", heading: "Dashboard", link: "Dashboard" },
  { path: "/calendar", heading: "Calendar", link: "Calendar" },
  { path: "/tasks", heading: "Tasks", link: "Tasks" },
  { path: "/life", heading: "Life areas", link: "Life areas" },
  { path: "/planner", heading: "Planner", link: "Planner" },
  { path: "/settings", heading: "Settings", link: "Settings" },
] as const;

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

for (const route of ROUTES) {
  test(`${route.path} renders without client errors`, async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto(route.path);
    await expect(page.getByRole("heading", { level: 1, name: route.heading })).toBeVisible();
    await expect(page).toHaveTitle(
      route.path === "/" ? "Dashboard · Orbit" : `${route.heading} · Orbit`,
    );
    expect(errors).toEqual([]);
  });
}

test("desktop sidebar navigates between every section", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sidebar is hidden below the lg breakpoint");
  await page.goto("/");
  const sidebar = page.getByRole("complementary");
  for (const route of ROUTES.slice(1)) {
    await sidebar.getByRole("link", { name: route.link }).click();
    await expect(page).toHaveURL(route.path);
    await expect(page.getByRole("heading", { level: 1, name: route.heading })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: route.link })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
});

test("mobile menu opens, navigates, and closes", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile-only navigation");
  await page.goto("/");
  await expect(page.getByRole("complementary")).toBeHidden();

  await page.getByRole("button", { name: "Open navigation menu" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("link", { name: "Planner" }).click();

  await expect(page).toHaveURL("/planner");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Planner" })).toBeVisible();
});

test("theme can be switched to dark and persists across navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Change color theme" }).first().click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.goto("/tasks");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
});

test("skip link moves focus to the main content", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard flow is verified on desktop");
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("unknown routes return a 404 page", async ({ page }) => {
  const response = await page.goto("/does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
