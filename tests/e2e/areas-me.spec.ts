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
    // Set by the student, so the area guesser leaves it alone.
    area_set_by_user: true,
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
  // The slot is the first free one within a week. On today, its block is on this timeline; on a
  // later day (late evening) the row read above is the proof, and Undo goes at once: the toast
  // and its Undo hide after 6 s.
  const onToday = dateIn(ZONE, Date.parse(start_at!)) === dateIn(ZONE);
  const block = timeline(page).getByRole("button", { name: /^Gym, / });
  if (onToday) await expect(block).toBeVisible();

  // Wait on the Undo's own delete (the request naming this event), not the suggestion log's.
  const undone = page.waitForResponse(
    (r) => isAction(r.request()) && (r.request().postData() ?? "").includes(id),
  );
  await toast(page, "Scheduled: Gym, ").getByRole("button", { name: "Undo" }).click();
  expect((await undone).ok()).toBe(true);
  const left = await adminClient().from("events").select("id").eq("id", id);
  expect(left.data).toEqual([]);
  if (onToday) {
    await page.reload();
    await expect(block).toHaveCount(0);
  }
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
  const monday = thisMonday();
  // Every event sits between Monday 00:00 and 02:00 New York, this week's and last week's, so this
  // week holds them and a usual week "so far" counts them whatever the time; the test waits out a
  // week under 2 hours old.
  test.skip(
    Date.now() < Date.parse(newYorkTime(monday, "02:00")),
    "this week is under 2 hours old",
  );
  const owner = await signInInNewYork(page);
  const school = await areaId(owner, "School");
  const friends = await areaId(owner, "Friends");
  const lastMonday = addDays(monday, -7);
  await seedIn(owner, school, "Lecture", ...on(lastMonday, "00:00", "02:00")); // 2h
  await seedIn(owner, friends, "Dinner", ...on(lastMonday, "00:20", "01:20")); // 1h
  await seedIn(owner, school, "Study", ...on(monday, "00:00", "02:00")); // 2h
  await seedIn(owner, friends, "Coffee", ...on(monday, "00:20", "01:20")); // 1h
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
  // The average is over the 6 weeks before this one, each to the same time: 2h and 1h last week.
  await expect(week.getByText("School: 2h this week, usual 20m")).toBeAttached();
  await expect(week.getByText("Friends: 1h this week, usual 10m")).toBeAttached();
  await expectNoAxeViolations(page);

  await page.goto("/areas");
  await expect(page.getByRole("link", { name: /School/ }).first()).toBeVisible();
  await expectNoAxeViolations(page);

  await page.goto(`/areas/${school}`);
  await expect(page.getByRole("heading", { name: "Checklist" })).toBeVisible();
  await expectNoAxeViolations(page);
});

/** Instants for `from`-`to` New York wall time on `date`. */
function on(date: string, from: string, to: string): [string, string] {
  return [newYorkTime(date, from), newYorkTime(date, to)];
}
