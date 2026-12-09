import { expect, test, type Page } from "@playwright/test";
import {
  addDays,
  dateIn,
  nextMonday,
  openEditor,
  seed,
  signInInNewYork,
  toast,
  tomorrow,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): rules repeat in the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 90_000 });

const gymOn = (page: Page, date: string) =>
  page.locator(`[data-day="${date}"]`).getByRole("button", { name: /^Gym, / });
const weekday = (date: string) =>
  new Date(Date.parse(date)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

async function openGym(page: Page, date: string) {
  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  await openEditor(page, "Gym", () => gymOn(page, date).click());
}

/** Loads each day on Today and checks how many Gym blocks it has. */
async function expectGyms(page: Page, days: [string, number][]) {
  for (const [day, count] of days) {
    await page.goto(`/?date=${day}`);
    await expect(page.locator(`[data-day="${day}"]`)).toBeVisible();
    await calendarHydrated(page); // so a day with none can't pass before its blocks render
    await expect(gymOn(page, day)).toHaveCount(count);
  }
}

// Desktop's card and the phone's panel share the form, so these run on both.
test("Make an event repeat weekly from the card; next week has it", async ({ page }) => {
  const owner = await signInInNewYork(page);
  const date = tomorrow();
  await seed(owner, "Gym", date);

  await openGym(page, date);
  await page.getByLabel("Repeats").selectOption({ label: `Weekly on ${weekday(date)}` });
  await page.keyboard.press("Escape");
  await expect(toast(page, "Event now repeats")).toBeVisible({ timeout: 15_000 });

  await page.goto(`/?date=${addDays(date, 7)}`);
  await expect(gymOn(page, addDays(date, 7))).toHaveAccessibleName(/^Gym, 2pm to 3pm/);
});

test("Custom every 2 weeks on Mon and Wed: the week after next has both, next week has none", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  // Seeded on a Monday, so the expected weeks never depend on today's weekday.
  const monday = nextMonday();
  await seed(owner, "Gym", monday);

  await openGym(page, monday);
  await page.getByLabel("Repeats").selectOption({ label: "Custom…" });
  const dialog = page.getByRole("dialog", { name: "Custom recurrence" });
  await dialog.getByLabel("Repeat every").fill("2");
  await expect(dialog.getByRole("button", { name: "Monday" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog.getByRole("button", { name: "Wednesday" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Repeats")).toHaveValue("custom-current");
  await page.keyboard.press("Escape");
  await expect(toast(page, "Event now repeats")).toBeVisible({ timeout: 15_000 });

  await expectGyms(
    page,
    [0, 7, 14].flatMap((week) => [
      [addDays(monday, week), week === 7 ? 0 : 1],
      [addDays(monday, week + 2), week === 7 ? 0 : 1],
    ]) as [string, number][],
  );
});

test("Does not repeat on a middle occurrence: earlier days stay, later days are gone, the chosen stays", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const today = dateIn(ZONE);
  const date = tomorrow();
  await seed(owner, "Gym", today, "14:00", "15:00", "RRULE:FREQ=DAILY");

  await openGym(page, date);
  await page.getByLabel("Repeats").selectOption({ label: "Does not repeat" });
  await page.keyboard.press("Escape");
  // No question: a stop never asks.
  await expect(toast(page, "Event no longer repeats")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await expectGyms(page, [
    [today, 1],
    [date, 1],
    [addDays(date, 1), 0],
    [addDays(date, 2), 0],
  ]);
  await openGym(page, date);
  await expect(page.getByLabel("Repeats").locator("option:checked")).toHaveText("Does not repeat");
});

test("Change a series to daily with All events: every day this week has it", async ({ page }) => {
  const owner = await signInInNewYork(page);
  const monday = nextMonday();
  await seed(owner, "Gym", monday, "14:00", "15:00", "RRULE:FREQ=WEEKLY;BYDAY=MO");

  await openGym(page, monday);
  await page.getByLabel("Repeats").selectOption({ label: "Daily" });
  await page.keyboard.press("Escape");
  const ask = page.getByRole("alertdialog", { name: "Change repeating event" });
  // The first occurrence: only All events (a rule change never offers This event).
  await expect(ask.getByRole("button", { name: "All events" })).toBeVisible();
  await expect(ask.getByRole("button", { name: "This event" })).toHaveCount(0);
  await expect(ask.getByRole("button", { name: "This and following events" })).toHaveCount(0);
  await ask.getByRole("button", { name: "All events" }).click();
  await expect(toast(page, "All events updated")).toBeVisible({ timeout: 15_000 });

  await expectGyms(
    page,
    [0, 1, 2, 3, 4, 5, 6].map((d) => [addDays(monday, d), 1]),
  );
});

test("Custom… opens on Enter, not on arrowing onto it", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard flow is verified on desktop");
  const owner = await signInInNewYork(page);
  const date = tomorrow();
  await seed(owner, "Gym", date);

  await openGym(page, date);
  const repeats = page.getByLabel("Repeats");
  // macOS's closed select ignores arrows and End (they open its menu, which a headless run never
  // shows); typing a letter steps it the same way, inside the keydown. CI's Linux takes the arrows.
  await repeats.focus();
  await page.keyboard.press(process.platform === "darwin" ? "c" : "End");
  await expect(repeats).toHaveValue("custom");
  await expect(repeats).toBeFocused(); // an opened dialog would have taken focus
  const dialog = page.getByRole("dialog", { name: "Custom recurrence" });
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
});
