import { expect, test, type Page } from "@playwright/test";
import { adminClient } from "../integration/helpers";
import {
  addDays,
  dateIn,
  openEditor,
  newYorkTime,
  seed,
  signInInNewYork,
  timeline,
  toast,
  tomorrow,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): days and basics are New York's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 90_000 });

/** Clicks until `done` holds: a click before the page hydrates does nothing. */
async function clickUntil(click: () => Promise<void>, done: () => Promise<void>) {
  await expect(async () => {
    await click();
    await done();
  }).toPass({ timeout: 15_000 });
}

/** This week's Monday in New York (Monday weeks, the default). */
function thisMonday(): string {
  const today = dateIn(ZONE);
  return addDays(today, -((new Date(Date.parse(today)).getUTCDay() + 6) % 7));
}

const sleepBlock = (page: Page) => timeline(page).getByRole("button", { name: /^Sleep/ });

test("an area switched off: its event draws lighter, Today's planned time drops it, Me says Not counted", async ({
  page,
}) => {
  const monday = thisMonday();
  // Me's event sits at Monday 00:00 New York so it is always this week; wait out a week under 1 hour old.
  test.skip(Date.now() < Date.parse(newYorkTime(monday, "01:00")), "this week is under 1 hour old");
  const owner = await signInInNewYork(page);
  const db = adminClient();
  const area = await db
    .from("life_areas")
    .select("id")
    .eq("owner_id", owner)
    .eq("name", "School")
    .single();
  expect(area.error).toBeNull();
  const date = tomorrow();
  for (const [day, from, to] of [
    [date, "14:00", "15:00"],
    [monday, "00:00", "01:00"],
  ] as const) {
    const { error } = await db.from("events").insert({
      owner_id: owner,
      life_area_id: area.data!.id,
      title: "Lecture",
      start_at: newYorkTime(day, from),
      end_at: newYorkTime(day, to),
      time_zone: ZONE,
    });
    expect(error).toBeNull();
  }

  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  // In main: a streamed copy can sit in a hidden container for a moment.
  await expect(page.locator("#main").getByText("1h planned")).toBeVisible();
  await expect(timeline(page).locator('[data-counts="false"]')).toHaveCount(0);

  await page.goto(`/areas/${area.data!.id}`);
  const counts = page.getByRole("switch", { name: "Count toward my day" });
  await clickUntil(
    () => counts.uncheck({ timeout: 1000 }),
    () => expect(counts).not.toBeChecked({ timeout: 1000 }),
  );
  await expect
    .poll(
      async () =>
        (await db.from("life_areas").select("counts").eq("id", area.data!.id).single()).data
          ?.counts,
    )
    .toBe(false);

  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  await expect(timeline(page).locator('[data-counts="false"]')).toContainText("Lecture");
  await expect(page.locator("#main").getByText("0m planned")).toBeVisible();

  await page.goto("/me");
  await expect(page.getByText(/^Not counted: School /)).toBeVisible();
});

test("the night is empty time: a click at 2am opens a new event; the Sleep label opens the card", async ({
  page,
}) => {
  await signInInNewYork(page);
  await page.goto(`/?date=${tomorrow()}`);
  await calendarHydrated(page);
  const block = sleepBlock(page);
  await expect(block).toHaveAccessibleName(/^Sleep, 12am to 8am$/);

  await clickUntil(
    () => block.getByText("Sleep", { exact: true }).click({ timeout: 1000 }),
    () => expect(page.getByRole("dialog", { name: "Sleep" })).toBeVisible({ timeout: 1000 }),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Sleep" })).toBeHidden();

  const twoAm = timeline(page).getByText("2am", { exact: true });
  await twoAm.scrollIntoViewIfNeeded();
  const label = (await twoAm.boundingBox())!;
  const column = (await block.boundingBox())!;
  // 2:15am, mid-column: inside the night, away from its label.
  const at = { x: column.x + column.width / 2, y: label.y + label.height / 2 + 1 + 15 };
  await openEditor(page, "", () => page.mouse.click(at.x, at.y), "02:00");
});

test("a party until 2:30am before an 8am class: short-night notice, the sleep block after it, Bed sticks, Back to Orbit's time restores", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const date = tomorrow();
  const next = addDays(date, 1);
  const { error } = await adminClient()
    .from("events")
    .insert({
      owner_id: owner,
      title: "Party",
      start_at: newYorkTime(date, "22:00"),
      end_at: newYorkTime(next, "02:30"),
      time_zone: ZONE,
    });
  expect(error).toBeNull();
  await seed(owner, "Class", next, "08:00", "09:00");

  // The notice is on the night's own day.
  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  const panel = page.getByRole("region", { name: "From Orbit" });
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(
    Date.parse(date),
  );
  // One notice shows at a time, so its title and body are the same message.
  const body = panel.getByText("Party ends at 2:30am and Class starts at 8am.");
  await expect(async () => {
    if (!(await body.isVisible()))
      await panel.getByRole("button", { name: "Next message" }).click({ timeout: 500 });
    await expect(body).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(panel.locator("b").first()).toHaveText(
    new RegExp(`^${weekday} night: about .+ of sleep\\.$`),
  );

  // The block is on the morning it ends, right after the party.
  await page.goto(`/?date=${next}`);
  await calendarHydrated(page);
  const block = sleepBlock(page);
  await expect(block).toHaveAccessibleName(/^Sleep · about .+, 2:\d\dam to /);
  const usual = (await block.getAttribute("aria-label"))!;

  await clickUntil(
    () => block.getByText(/^Sleep/).click({ timeout: 1000 }),
    () => expect(page.getByRole("dialog", { name: "Sleep" })).toBeVisible({ timeout: 1000 }),
  );
  const card = page.getByRole("dialog", { name: "Sleep" });
  await card.getByLabel("Bed").selectOption({ label: "4am" });
  await expect(toast(page, "Bed moved to 4am")).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("button", { name: "Back to Orbit's time" })).toBeVisible({
    timeout: 15_000,
  });

  await page.reload();
  await calendarHydrated(page);
  await expect(sleepBlock(page)).toHaveAccessibleName(/, 4am to /);

  await clickUntil(
    () =>
      sleepBlock(page)
        .getByText(/^Sleep/)
        .click({ timeout: 1000 }),
    () =>
      expect(page.getByRole("button", { name: "Back to Orbit's time" })).toBeVisible({
        timeout: 1000,
      }),
  );
  await page.getByRole("button", { name: "Back to Orbit's time" }).click();
  await expect(toast(page, "Sleep back to Orbit's time")).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await calendarHydrated(page);
  await expect(sleepBlock(page)).toHaveAccessibleName(usual);
});

test("a night-shift routine (up 15:00, bed 07:00): Find a time puts an Inbox task between 22:00 and 05:00", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  // Busy 15:00-22:00 New York on today and the next 6 days: with Orbit's usual day the first free
  // time is 8am-3pm (or tomorrow's), with this routine only 22:00-05:00, whenever the test runs.
  const today = dateIn(ZONE);
  for (let i = 0; i < 7; i++) await seed(owner, "Shift", addDays(today, i), "15:00", "22:00");
  // Row inputs save on change; heavyAfter moves with the shift (nothing after it is planned).
  await page.goto("/settings/routine");
  const routine = async () =>
    (
      await adminClient()
        .from("routine_settings")
        .select("settings")
        .eq("owner_id", owner)
        .maybeSingle()
    ).data?.settings as { up: number; bed: number; heavyAfter: number } | undefined;
  for (const [label, value, key, minute] of [
    ["Up at", "15:00", "up", 900],
    ["In bed by", "07:00", "bed", 420],
    ["No heavy work after", "05:00", "heavyAfter", 300],
  ] as const) {
    await expect(async () => {
      // A fill of the value already in the field fires no change: a retry after an early one needs another first.
      await page.getByLabel(label).fill("12:00");
      await page.getByLabel(label).fill(value);
      // Wait for the save: a single read right away sees the "12:00" one on a slow server (CI).
      await expect.poll(async () => (await routine())?.[key], { timeout: 5000 }).toBe(minute);
    }).toPass({ timeout: 30_000 });
  }

  await page.goto("/");
  await calendarHydrated(page);
  await page.getByLabel("Add something or ask Orbit").fill("Read chapter 3");
  await page.keyboard.press("Enter");
  await expect(toast(page, "Added to Inbox: Read chapter 3")).toBeVisible({ timeout: 15_000 });

  await page.goto("/inbox");
  const row = page.getByRole("listitem").filter({ hasText: "Read chapter 3" });
  await expect(async () => {
    await row.getByRole("button", { name: "Schedule then" }).click({ timeout: 1000 });
    await expect(toast(page, "Scheduled: Read chapter 3, ")).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 15_000 });

  const saved = await adminClient()
    .from("events")
    .select("start_at, end_at")
    .eq("owner_id", owner)
    .not("task_id", "is", null)
    .single();
  expect(saved.error).toBeNull();
  const wall = (at: string) => {
    const [h, m] = new Date(at)
      .toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" })
      .split(":")
      .map(Number);
    return h! * 60 + m!;
  };
  const start = wall(saved.data!.start_at!);
  const length = (Date.parse(saved.data!.end_at!) - Date.parse(saved.data!.start_at!)) / 60_000;
  // Inside 22:00-05:00 (7 hours from 22:00), on either side of midnight.
  expect(((start - 1320 + 1440) % 1440) + length).toBeLessThanOrEqual(420);
});
