import { expect, test, type Page } from "@playwright/test";
import { addDays, dateIn, seed, signInInNewYork, toast, ZONE } from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): chips, ghost and block use the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 90_000 });

const DAY_MS = 86_400_000;
const weekday = (date: string) => new Date(Date.parse(date)).getUTCDay();
const nowInNewYork = () =>
  new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(
    Date.now(),
  );

/** The date "sunday 10am" means in New York right now: today only while 10am is still ahead. */
function sunday10am(): string {
  const today = dateIn(ZONE);
  const days = (7 - weekday(today)) % 7;
  return addDays(today, days === 0 && nowInNewYork() >= "10:00" ? 7 : days);
}
/** "Today", "Tomorrow", "Sun" within 6 days, else "Dec 20" (the app's day labels). */
function label(date: string): string {
  const days = Math.round((Date.parse(date) - Date.parse(dateIn(ZONE))) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...(days <= 6 ? { weekday: "short" } : { month: "short", day: "numeric" }),
  }).format(Date.parse(date));
}

const bar = (page: Page) => page.getByLabel("Add something or ask Orbit");
const week = (page: Page, date: string) => page.goto(`/week?start=${date}`);
const weekGrid = (page: Page) => page.getByRole("region", { name: "Week timeline" });
const ghost = (page: Page) => page.locator("[data-add-ghost]");

/** Types into the bar once the calendar has hydrated (before that, Enter reloads the page). */
async function type(page: Page, text: string) {
  await calendarHydrated(page);
  await bar(page).fill("");
  await bar(page).fill(text);
}

test.describe("add bar", () => {
  test("gym sunday 10am 1h: the strip, the ghost, Enter, then the block after reload", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "the Week grid and its ghost are desktop-only");
    await signInInNewYork(page);
    const sunday = sunday10am();
    await week(page, sunday);
    await type(page, "gym sunday 10am 1h");
    await expect(
      page.locator("#" + (await bar(page).getAttribute("aria-describedby"))),
    ).toContainText("10am to 11am");
    await expect(weekGrid(page).locator(`[data-day="${sunday}"] [data-add-ghost]`)).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(toast(page, `Scheduled: Gym, ${label(sunday)} 10am`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(ghost(page)).toHaveCount(0);

    await page.reload();
    await expect(weekGrid(page).getByRole("button", { name: /^Gym, 10am to 11am/ })).toBeVisible();
  });

  test("Undo removes the block", async ({ page, isMobile }) => {
    test.skip(isMobile, "reads the block on the Week grid, desktop-only");
    await signInInNewYork(page);
    const sunday = sunday10am();
    await week(page, sunday);
    await type(page, "gym sunday 10am 1h");
    await expect(weekGrid(page).locator("[data-add-ghost]")).toBeVisible();
    await page.keyboard.press("Enter");
    const saved = toast(page, "Scheduled: Gym");
    await expect(saved).toBeVisible({ timeout: 15_000 });
    await saved.getByRole("button", { name: "Undo" }).click();
    await expect(toast(page, "Scheduled: Gym")).toHaveCount(0, { timeout: 15_000 });
    await page.reload();
    await expect(weekGrid(page).getByRole("button", { name: /^Gym, / })).toHaveCount(0);
  });

  test("no ghost left behind: Escape, navigating, Enter", async ({ page, isMobile }) => {
    test.skip(isMobile, "the Week grid and its ghost are desktop-only");
    await signInInNewYork(page);
    const sunday = sunday10am();
    await week(page, sunday);

    await type(page, "gym sunday 10am");
    await expect(ghost(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ghost(page)).toHaveCount(0);

    await type(page, "gym sunday 10am");
    await expect(ghost(page)).toBeVisible();
    await page.getByRole("link", { name: "Today", exact: true }).first().click();
    await expect(page).not.toHaveURL(/\/week/);
    await expect(ghost(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Week", exact: true }).first().click();
    await expect(weekGrid(page)).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);

    await week(page, sunday);
    await type(page, "gym sunday 10am");
    await expect(ghost(page)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(toast(page, "Scheduled: Gym")).toBeVisible({ timeout: 15_000 });
    await expect(ghost(page)).toHaveCount(0);
    await expect(weekGrid(page).getByRole("button", { name: /^Gym, 10am/ })).toBeVisible();
  });

  test("essay due friday goes to the Inbox with its due day", async ({ page }) => {
    await signInInNewYork(page);
    await page.goto("/");
    await type(page, "essay due friday");
    await page.keyboard.press("Enter");
    await expect(toast(page, "Added to Inbox: Essay")).toBeVisible({ timeout: 15_000 });

    const today = dateIn(ZONE);
    const friday = addDays(today, (5 - weekday(today) + 7) % 7);
    await page.goto("/inbox");
    await expect(page.getByRole("listitem").filter({ hasText: "Essay" })).toContainText(
      `Due ${label(friday)}`,
    );
  });

  test("a question: Enter opens Ask Orbit, which answers it", async ({ page }) => {
    await signInInNewYork(page);
    await page.goto("/");
    await type(page, "what should I do tonight?");
    await expect(page.getByText("Enter asks Orbit")).toBeVisible();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Ask Orbit" });
    await expect(sheet.getByText("what should I do tonight?")).toBeVisible();
    // Free time, read by the rules (the AI switch is off): the picker's moods.
    await expect(sheet.getByRole("group", { name: "How you feel" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(bar(page)).toHaveValue("");
  });

  test("an overlap warns, and Enter schedules it anyway next to the event", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "reads blocks on the Week grid, desktop-only");
    const owner = await signInInNewYork(page);
    const sunday = sunday10am();
    await seed(owner, "Standup", sunday, "10:00", "11:00");
    await week(page, sunday);
    await type(page, "gym sunday 10am");
    await expect(page.getByText("Overlaps Standup. Enter schedules it anyway")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(toast(page, "Scheduled: Gym")).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(weekGrid(page).getByRole("button", { name: /^Gym, 10am/ })).toBeVisible();
    await expect(weekGrid(page).getByRole("button", { name: /^Standup, 10am/ })).toBeVisible();
  });
});
