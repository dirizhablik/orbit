import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { adminClient } from "../integration/helpers";
import {
  addDays,
  DAY_MS,
  dateIn,
  isAction,
  newYorkTime,
  openEditor,
  signInInNewYork,
  timeline,
  toast,
  tomorrow,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo). The user's AI switch is off (the
// fake AI is in ask-ai.spec.ts), so Ask Orbit answers from its local rules, and areas are guessed on this machine's own embedder.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 120_000 });

const db = () => adminClient();

async function areaId(owner: string, name: string): Promise<string> {
  const { data, error } = await db()
    .from("life_areas")
    .select("id")
    .eq("owner_id", owner)
    .eq("name", name)
    .single();
  expect(error).toBeNull();
  return data!.id;
}

async function seedEvent(
  owner: string,
  title: string,
  start: string,
  end: string,
  extra: { life_area_id?: string; area_guess?: "unsure" } = {},
) {
  const { error } = await db()
    .from("events")
    .insert({ owner_id: owner, title, start_at: start, end_at: end, time_zone: ZONE, ...extra });
  expect(error).toBeNull();
}

const block = (page: Page, title: string) =>
  timeline(page).getByRole("button", { name: new RegExp(`^${title}, `) });

/** Opens the Ask Orbit sheet (clicking until it opens: a click before hydration does nothing). */
async function openAsk(page: Page) {
  await calendarHydrated(page);
  const sheet = page.getByRole("dialog", { name: "Ask Orbit" });
  await expect(async () => {
    await page.getByRole("button", { name: "Ask Orbit" }).click({ timeout: 1000 });
    await expect(sheet).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return sheet;
}

async function ask(page: Page, question: string) {
  const sheet = await openAsk(page);
  await sheet.getByLabel("Ask about your time").fill(question);
  await sheet.getByRole("button", { name: "Ask", exact: true }).click();
  return sheet;
}

/** The first Saturday from tomorrow on: always inside Ask Orbit's 7 days ahead. */
function nextSaturday(): string {
  const from = tomorrow();
  return addDays(from, (6 - new Date(Date.parse(from)).getUTCDay() + 7) % 7);
}

/** This week's Monday in New York (Monday weeks, the default). */
function thisMonday(): string {
  const today = dateIn(ZONE);
  return addDays(today, -((new Date(Date.parse(today)).getUTCDay() + 6) % 7));
}

test("an area set by hand is learned: a new event with the same title lands there", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const friends = await areaId(owner, "Friends");
  const date = tomorrow();
  await seedEvent(owner, "Piano lesson", newYorkTime(date, "10:00"), newYorkTime(date, "11:00"));

  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  await openEditor(page, "Piano lesson", () => block(page, "Piano lesson").click());
  await page.getByLabel("Area", { exact: true }).selectOption({ label: "Friends" });
  const saved = page.waitForResponse((r) => isAction(r.request()));
  await page.keyboard.press("Escape");
  expect((await saved).ok()).toBe(true);
  await expect
    .poll(async () => (await db().from("area_examples").select("title").eq("owner_id", owner)).data)
    .toEqual([{ title: "piano lesson" }]);

  const twoPm = timeline(page).getByText("2pm", { exact: true });
  await openEditor(
    page,
    "",
    async () => {
      await twoPm.scrollIntoViewIfNeeded();
      const box = (await twoPm.boundingBox())!;
      await page.mouse.click(box.x + 150, box.y + box.height / 2 + 15);
    },
    "14:00",
  );
  await page.getByPlaceholder("Add title").fill("Piano lesson");
  const created = page.waitForResponse((r) => isAction(r.request()));
  await page.keyboard.press("Escape");
  expect((await created).ok()).toBe(true);
  await expect(toast(page, "Event added")).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(
      async () =>
        (
          await db()
            .from("events")
            .select("life_area_id")
            .eq("owner_id", owner)
            .eq("title", "Piano lesson")
            .gte("start_at", newYorkTime(date, "13:00"))
        ).data,
      { timeout: 30_000 },
    )
    .toEqual([{ life_area_id: friends }]);
});

test("an unsure event asks on Today; answering Other moves its hours to that area", async ({
  page,
}) => {
  const monday = thisMonday();
  test.skip(
    Date.now() < Date.parse(newYorkTime(monday, "02:00")),
    "this week is under 2 hours old",
  );
  const owner = await signInInNewYork(page);
  const friends = await areaId(owner, "Friends");
  const school = await areaId(owner, "School");
  await seedEvent(
    owner,
    "Reading group",
    newYorkTime(monday, "00:00"),
    newYorkTime(monday, "02:00"),
    {
      life_area_id: friends,
      area_guess: "unsure",
    },
  );

  await page.goto("/");
  await calendarHydrated(page);
  const row = page
    .getByRole("region", { name: "Which area?" })
    .getByRole("listitem")
    .filter({ hasText: "Reading group" });
  await expect(row.getByRole("button", { name: "Friends?" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Leave Reading group unsorted" })).toBeVisible();
  await expect(async () => {
    await row.getByRole("button", { name: "Other" }).click({ timeout: 1000 });
    await expect(row.getByLabel("Area for Reading group")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  const answered = page.waitForResponse((r) => isAction(r.request()));
  await row.getByLabel("Area for Reading group").selectOption({ label: "School" });
  expect((await answered).ok()).toBe(true);
  await expect(toast(page, "Sorted: Reading group → School")).toBeVisible({ timeout: 15_000 });

  const stored = await db()
    .from("events")
    .select("life_area_id, area_guess")
    .eq("owner_id", owner)
    .eq("title", "Reading group")
    .single();
  expect(stored.data).toEqual({ life_area_id: school, area_guess: null });

  // The stat's number sits just above its "this week" label.
  const thisWeek = () => page.locator("div:has(> b + span:text-is('this week')) > b");
  await page.goto(`/areas/${school}`);
  await expect(thisWeek()).toHaveText("2h");
  await page.goto(`/areas/${friends}`);
  await expect(thisWeek()).not.toHaveText("2h");
});

test("the event editor asks Which area? for an unsure event, and the guess answers it", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const friends = await areaId(owner, "Friends");
  const date = tomorrow();
  await seedEvent(owner, "Lab report", newYorkTime(date, "10:00"), newYorkTime(date, "11:00"), {
    life_area_id: friends,
    area_guess: "unsure",
  });
  await page.goto(`/?date=${date}`);
  await calendarHydrated(page);
  await openEditor(page, "Lab report", () => block(page, "Lab report").click());
  await expect(page.getByText("Orbit isn't sure.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Other", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave Lab report unsorted" })).toBeVisible();
  const answered = page.waitForResponse((r) => isAction(r.request()));
  await page.getByRole("button", { name: "Friends?" }).click();
  expect((await answered).ok()).toBe(true);
  await expect(page.getByText("Orbit isn't sure.")).toHaveCount(0);
  const stored = await db()
    .from("events")
    .select("life_area_id, area_guess")
    .eq("owner_id", owner)
    .eq("title", "Lab report")
    .single();
  expect(stored.data).toEqual({ life_area_id: friends, area_guess: null });
});

test("Plan my day previews the Inbox tasks, Add all puts them on the timeline and Undo takes them back", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const rows = ["Write essay", "Read chapter"].map((title) => ({
    owner_id: owner,
    title,
    status: "todo",
    source: "orbit",
  }));
  expect((await db().from("tasks").insert(rows)).error).toBeNull();
  // Tomorrow, so the answer doesn't depend on how late today is.
  await page.goto(`/?date=${tomorrow()}`);
  const sheet = await ask(page, "Plan my day tomorrow");
  await expect(sheet.getByText(/2 tasks fit between/)).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByRole("button", { name: /^Add$/ })).toHaveCount(2);

  const booked = page.waitForResponse((r) => isAction(r.request()));
  await sheet.getByRole("button", { name: "Add all" }).click();
  expect((await booked).ok()).toBe(true);
  await expect(toast(page, "Scheduled 2 tasks")).toBeVisible({ timeout: 15_000 });
  await expect(block(page, "Write essay")).toBeVisible();
  await expect(block(page, "Read chapter")).toBeVisible();
  const linked = () =>
    db()
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", owner)
      .not("task_id", "is", null);
  await expect.poll(async () => (await linked()).count).toBe(2);

  await toast(page, "Scheduled 2 tasks").getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await linked()).count).toBe(0);
  await expect(block(page, "Write essay")).toHaveCount(0);
});

test("Can I go to the party saturday? answers from the calendar with a shorter plan", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const saturday = nextSaturday();
  const sunday = addDays(saturday, 1);
  await seedEvent(owner, "Party", newYorkTime(saturday, "21:00"), newYorkTime(sunday, "01:00"));
  // Something early the next morning cuts the sleep before it short.
  await seedEvent(owner, "Practice", newYorkTime(sunday, "07:30"), newYorkTime(sunday, "08:30"));
  await seedEvent(
    owner,
    "Lecture",
    newYorkTime(addDays(saturday, 2), "09:00"),
    newYorkTime(addDays(saturday, 2), "10:00"),
  );

  await page.goto("/");
  const sheet = await ask(page, "Can I go to the party saturday?");
  await expect(sheet.getByRole("button", { name: /^Go from 9pm to / })).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByRole("button", { name: "Skip it" })).toBeVisible();
});

test("Today streams Slipping and Which area?; navigating away and back works; no axe violations with them or the Ask Orbit sheet", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const gym = await areaId(owner, "Gym");
  const friends = await areaId(owner, "Friends");
  const date = tomorrow();
  await seedEvent(owner, "Board games", newYorkTime(date, "19:00"), newYorkTime(date, "21:00"), {
    life_area_id: friends,
    area_guess: "unsure",
  });
  const habit = await db()
    .from("habits")
    .insert({
      owner_id: owner,
      life_area_id: gym,
      title: "Gym",
      cadence_kind: "per_week",
      cadence_n: 3,
      counting: "checkoff",
      created_at: new Date(Date.now() - 10 * DAY_MS).toISOString(),
    });
  expect(habit.error).toBeNull();

  await page.goto("/");
  await calendarHydrated(page);
  await expect(page.getByRole("region", { name: "Slipping" })).toContainText("Gym");
  await expect(page.getByRole("region", { name: "Which area?" })).toContainText("Board games");

  await page.getByRole("link", { name: "Week", exact: true }).first().click();
  await expect(page).toHaveURL(/\/week/);
  await page.getByRole("link", { name: "Today", exact: true }).first().click();
  await expect(page.getByRole("region", { name: "Which area?" })).toContainText("Board games");

  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  const violations = async () =>
    (await new AxeBuilder({ page }).withTags(tags).analyze()).violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`,
    );
  expect(await violations()).toEqual([]);

  const sheet = await openAsk(page);
  await expect(sheet.getByRole("button", { name: "Plan my day" })).toBeVisible({ timeout: 15_000 });
  expect(await violations()).toEqual([]);
});
