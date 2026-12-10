import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { adminClient } from "../integration/helpers";
import {
  addDays,
  DAY_MS,
  dateIn,
  isAction,
  newYorkTime,
  signInInNewYork,
  timeline,
  toast,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): days and weeks are New York's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 90_000 });

/** The id of the user's default area named `name` (first run creates them). */
async function areaId(owner: string, name: string): Promise<string> {
  const { data, error } = await adminClient()
    .from("life_areas")
    .select("id")
    .eq("owner_id", owner)
    .eq("name", name)
    .single();
  expect(error).toBeNull();
  return data!.id;
}

/** An Orbit event in `area`, between two instants. */
async function seedIn(owner: string, area: string, title: string, start: string, end: string) {
  const { error } = await adminClient().from("events").insert({
    owner_id: owner,
    life_area_id: area,
    title,
    start_at: start,
    end_at: end,
    time_zone: ZONE,
  });
  expect(error).toBeNull();
}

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

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`),
  ).toEqual([]);
}

test("add a habit on an area page; when it slips, Today plans it and Undo takes the block back", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const gym = await areaId(owner, "Gym");
  await page.goto(`/areas/${gym}`);
  await clickUntil(
    () => page.getByRole("button", { name: "Add a habit" }).click({ timeout: 1000 }),
    () => expect(page.getByRole("dialog", { name: "Add a habit" })).toBeVisible({ timeout: 1000 }),
  );
  const dialog = page.getByRole("dialog", { name: "Add a habit" });
  await dialog.getByLabel("Title", { exact: true }).fill("Gym");
  await dialog.getByRole("spinbutton", { name: "Times" }).fill("3");
  await dialog.getByRole("button", { name: "Add" }).click();
  const habits = page.getByRole("list", { name: "Habits" });
  await expect(habits.getByText("Gym", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(habits).toContainText("3 times a week");

  // Made 10 days ago with nothing in the area since: past twice its 3-a-week gap.
  const backdated = await adminClient()
    .from("habits")
    .update({ created_at: new Date(Date.now() - 10 * DAY_MS).toISOString() })
    .eq("owner_id", owner)
    .eq("title", "Gym");
  expect(backdated.error).toBeNull();

  await page.goto("/");
  await calendarHydrated(page);
  const slipping = page.getByRole("region", { name: "Slipping" });
  const row = slipping.getByRole("listitem").filter({ hasText: "Gym" });
  await expect(row).toContainText("10 days");
  const plan = row.getByRole("button", { name: /^Plan / });
  const when = (await plan.textContent())!.replace(/^Plan /, "");
  await plan.click();
  await expect(toast(page, `Scheduled: Gym, ${when}`)).toBeVisible({ timeout: 15_000 });

  const saved = await adminClient()
    .from("events")
    .select("id, start_at")
    .eq("owner_id", owner)
    .eq("title", "Gym")
    .single();
  expect(saved.error).toBeNull();
  const { id, start_at } = saved.data!;
  // The slot is the first free one within a week: today's timeline, or its own day's in a second
  // tab. That tab only reads the server's render: the toast (and its Undo) hides after 6 s.
  const day = dateIn(ZONE, Date.parse(start_at!));
  const view = day === dateIn(ZONE) ? page : await page.context().newPage();
  if (view !== page) await view.goto(`/?date=${day}`);
  const block = timeline(view).getByRole("button", { name: /^Gym, / });
  await expect(block).toBeVisible();

  // Wait on the Undo's own save (the one naming this event), not the suggestion log's.
  const undone = page.waitForResponse(
    (r) => isAction(r.request()) && (r.request().postData() ?? "").includes(id),
  );
  await toast(page, "Scheduled: Gym, ").getByRole("button", { name: "Undo" }).click();
  expect((await undone).ok()).toBe(true);
  const left = await adminClient().from("events").select("id").eq("id", id);
  expect(left.data).toEqual([]);
  await view.reload();
  await expect(timeline(view).getByRole("button", { name: /^Gym, / })).toHaveCount(0);
});

test("a checklist item: add, check, and it survives a reload until Clear done", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  const school = await areaId(owner, "School");
  await page.goto(`/areas/${school}`);
  await clickUntil(
    () => page.getByRole("button", { name: "Add a checklist item" }).click({ timeout: 1000 }),
    () =>
      expect(page.getByRole("dialog", { name: "Add a checklist item" })).toBeVisible({
        timeout: 1000,
      }),
  );
  const dialog = page.getByRole("dialog", { name: "Add a checklist item" });
  await dialog.getByLabel("Text").fill("Buy a lab coat");
  await dialog.getByRole("button", { name: "Add" }).click();
  const item = page.getByRole("checkbox", { name: "Buy a lab coat" });
  await expect(item).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });

  const stored = async () =>
    (await adminClient().from("checklist_items").select("done").eq("owner_id", owner)).data;
  await item.click();
  await expect(item).toHaveAttribute("aria-checked", "true");
  await expect.poll(stored).toEqual([{ done: true }]);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Buy a lab coat" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await clickUntil(
    () => page.getByRole("button", { name: "Clear done" }).click({ timeout: 1000 }),
    () => expect(item).toHaveCount(0, { timeout: 1000 }),
  );
  await expect.poll(stored).toEqual([]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Coming up" })).toBeVisible();
  await expect(item).toHaveCount(0);
});

test("Me with two areas' events: This week shows both areas' hours; no axe violations on Areas and Me", async ({
  page,
}) => {
  const now = Date.now();
  const monday = thisMonday();
  // shortcut: this week's events end half an hour ago and last up to 2.5h; in the first 2.5h of a
  // week they would spill into last week, so the test skips then.
  test.skip(
    now - Date.parse(newYorkTime(monday, "00:00")) < 150 * 60_000,
    "too early in the week for 2.5h of past events",
  );
  const owner = await signInInNewYork(page);
  const school = await areaId(owner, "School");
  const friends = await areaId(owner, "Friends");
  const lastMonday = addDays(monday, -7);
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  await seedIn(owner, school, "Lecture", ...lastWeek(lastMonday, "09:00", "12:00"));
  await seedIn(owner, friends, "Dinner", ...lastWeek(lastMonday, "18:00", "19:00"));
  await seedIn(owner, school, "Study", ago(150), ago(30)); // 2h
  await seedIn(owner, friends, "Coffee", ago(90), ago(30)); // 1h
  // A fuller area page for axe: a habit, a person and a checklist item.
  const db = adminClient();
  for (const { error } of await Promise.all([
    db.from("habits").insert({
      owner_id: owner,
      life_area_id: school,
      title: "Read",
      cadence_kind: "per_week",
      cadence_n: 2,
      counting: "both",
    }),
    db
      .from("people")
      .insert({ owner_id: owner, life_area_id: friends, name: "Sam", every_days: 7 }),
    db
      .from("checklist_items")
      .insert({ owner_id: owner, life_area_id: school, text: "Return books", sort_order: 0 }),
  ]))
    expect(error).toBeNull();

  await page.goto("/me");
  const week = page.getByRole("region", { name: "This week" });
  // The average is over the 6 full weeks before this one: 3h and 1h last week.
  await expect(week.getByText("School: 2h this week, usual 30m")).toBeAttached();
  await expect(week.getByText("Friends: 1h this week, usual 10m")).toBeAttached();
  await expectNoAxeViolations(page);

  await page.goto("/areas");
  await expect(page.getByRole("link", { name: /School/ }).first()).toBeVisible();
  await expectNoAxeViolations(page);

  await page.goto(`/areas/${school}`);
  await expect(page.getByRole("heading", { name: "Checklist" })).toBeVisible();
  await expectNoAxeViolations(page);
});

/** Instants for `from`-`to` New York wall time on last week's Monday. */
function lastWeek(lastMonday: string, from: string, to: string): [string, string] {
  return [newYorkTime(lastMonday, from), newYorkTime(lastMonday, to)];
}
