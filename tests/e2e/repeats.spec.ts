import { expect, test, type Page } from "@playwright/test";
import {
  addDays,
  dateIn,
  isAction,
  mouseDrag,
  nextMonday,
  openEditor,
  seed,
  signInInNewYork,
  toast,
  tomorrow,
  yOnToday,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): rules repeat in the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 60_000 });

const DAILY = "RRULE:FREQ=DAILY";
const ask = (page: Page, title: string) => page.getByRole("alertdialog", { name: title });
const gymOn = (page: Page, date: string) =>
  page.locator(`[data-day="${date}"]`).getByRole("button", { name: /^Gym, / });

async function openToday(page: Page, date: string) {
  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
}

/** Drags Gym (2pm to 3pm) on Today's `date` 60 minutes later. */
async function dragGymAnHourLater(page: Page, date: string) {
  await yOnToday(page, 14 * 60); // centers the timeline
  const box = (await gymOn(page, date).boundingBox())!;
  const from = { x: box.x + 20, y: box.y + 20 };
  await mouseDrag(page, from, { ...from, y: from.y + 60 });
}

test.describe("drags", () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, "mouse drags are desktop-only"));

  test("Week: drag Wednesday's Gym to Thursday, All events: next week has Monday and Thursday", async ({
    page,
  }) => {
    const owner = await signInInNewYork(page);
    const monday = nextMonday();
    const [wednesday, thursday] = [2, 3].map((d) => addDays(monday, d));
    await seed(owner, "Gym", monday, "14:00", "15:00", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE");

    await page.goto(`/week?start=${monday}`);
    await calendarHydrated(page);
    const week = page.getByRole("region", { name: "Week timeline" });
    const block = (await gymOn(page, wednesday!).boundingBox())!;
    const target = (await week.locator(`[data-day="${thursday}"]`).boundingBox())!;
    const y = block.y + block.height / 2;
    await mouseDrag(page, { x: block.x + 10, y }, { x: target.x + 20, y });
    await ask(page, "Change repeating event").getByRole("button", { name: "All events" }).click();
    await expect(toast(page, "Moved all Gym events to Thu 2pm")).toBeVisible({ timeout: 15_000 });

    const next = addDays(monday, 7);
    await page.goto(`/week?start=${next}`);
    await expect(gymOn(page, next)).toHaveAccessibleName(/^Gym, 2pm to 3pm/);
    await expect(gymOn(page, addDays(next, 3))).toHaveAccessibleName(/^Gym, 2pm to 3pm/);
    await expect(gymOn(page, addDays(next, 2))).toHaveCount(0);
  });

  test("Today: drag a daily event later with This and following: earlier days keep the old time", async ({
    page,
  }) => {
    const owner = await signInInNewYork(page);
    const today = dateIn(ZONE);
    const date = tomorrow(); // not the series' first date, so This and following is offered
    await seed(owner, "Gym", today, "14:00", "15:00", DAILY);

    await openToday(page, date);
    await dragGymAnHourLater(page, date);
    await ask(page, "Change repeating event")
      .getByRole("button", { name: "This and following events" })
      .click();
    await expect(toast(page, "Moved this and following Gym events to 3pm")).toBeVisible({
      timeout: 15_000,
    });

    for (const [day, time] of [
      [today, "2pm to 3pm"],
      [date, "3pm to 4pm"],
      [addDays(date, 1), "3pm to 4pm"],
    ] as const) {
      await page.goto(`/?date=${day}`);
      await expect(gymOn(page, day)).toHaveAccessibleName(new RegExp(`^Gym, ${time}`));
    }
  });

  test("Cancel puts the block back and a reload shows nothing changed", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Gym", dateIn(ZONE), "14:00", "15:00", DAILY);
    await openToday(page, date);
    // Listening from here: every page load sends its own action (the stale-connection sync).
    const actions: string[] = [];
    page.on("request", (r) => {
      if (isAction(r)) actions.push(r.url());
    });
    await dragGymAnHourLater(page, date);
    const dialog = ask(page, "Change repeating event");
    await expect(dialog).toBeVisible();
    // Held at its new place while asked; the modal hides the page from roles, so by attribute.
    const held = page.locator(`[data-day="${date}"] [data-event-block]`);
    await expect(held).toHaveAttribute("aria-label", /^Gym, 3pm to 4pm/);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(gymOn(page, date)).toHaveAccessibleName(/^Gym, 2pm to 3pm/);
    expect(actions).toEqual([]);

    await page.reload();
    await expect(gymOn(page, date)).toHaveAccessibleName(/^Gym, 2pm to 3pm/);
  });
});

// Desktop's card and the phone's panel both ask.
test("Delete This and following: the chosen and later days are gone, the day before stays", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const today = dateIn(ZONE);
  const date = tomorrow();
  await seed(owner, "Gym", today, "14:00", "15:00", DAILY);

  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  await openEditor(page, "Gym", () => gymOn(page, date).click());
  await page.getByRole("button", { name: "Delete" }).click();
  await ask(page, "Delete repeating event")
    .getByRole("button", { name: "This and following events" })
    .click();
  await expect(toast(page, "This and following events deleted")).toBeVisible({ timeout: 15_000 });
  await expect(gymOn(page, date)).toHaveCount(0);

  for (const [day, count] of [
    [today, 1],
    [date, 0],
    [addDays(date, 1), 0],
  ] as const) {
    await page.goto(`/?date=${day}`);
    await expect(page.locator(`[data-day="${day}"]`)).toBeVisible();
    await expect(gymOn(page, day)).toHaveCount(count);
  }
});
