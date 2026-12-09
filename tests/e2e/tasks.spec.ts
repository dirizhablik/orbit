import { expect, test, type Page } from "@playwright/test";
import { adminClient } from "../integration/helpers";
import {
  dateIn,
  mouseDrag,
  signInInNewYork,
  timeline,
  toast,
  tomorrow,
  yOnToday,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";
import { signIn } from "./helpers/sign-in";

test.describe.configure({ timeout: 60_000 });

/** Types `text` in the add bar once the page has hydrated (before that, Enter reloads the page). */
async function addToInbox(page: Page, text: string) {
  await calendarHydrated(page);
  await page.getByLabel("Add something or ask Orbit").fill(text);
  await page.keyboard.press("Enter");
  await expect(toast(page, `Added to Inbox: ${text}`)).toBeVisible({ timeout: 15_000 });
}

test.describe("Inbox and Not scheduled yet", () => {
  // The profile zone (New York) differs from the browser's (Tokyo): slots and drops use the profile's.
  test.use({ timezoneId: "Asia/Tokyo" });

  test("add a task, Schedule then from the Inbox: it's on Week and gone from the Inbox", async ({
    page,
  }) => {
    const owner = await signInInNewYork(page);
    await page.goto("/");
    await addToInbox(page, "Buy groceries");

    await page.goto("/inbox");
    const row = page.getByRole("listitem").filter({ hasText: "Buy groceries" });
    await expect(row).toContainText(/Free /);
    const scheduleThen = row.getByRole("button", { name: "Schedule then" });
    // A click before hydration does nothing: retry until the toast says it scheduled.
    await expect(async () => {
      await scheduleThen.click({ timeout: 1000 });
      await expect(toast(page, "Scheduled: Buy groceries, ")).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 15_000 });

    // The slot is the first free one in New York: today or a later day, so open its week.
    const block = await adminClient()
      .from("events")
      .select("start_at")
      .eq("owner_id", owner)
      .not("task_id", "is", null)
      .single();
    expect(block.error).toBeNull();
    await page.goto(`/week?start=${dateIn(ZONE, Date.parse(block.data!.start_at!))}`);
    await expect(
      page.getByRole("region", { name: "Week timeline" }).getByRole("button", {
        name: /^Buy groceries, /,
      }),
    ).toBeVisible();

    await page.goto("/inbox");
    await expect(
      page.getByText("Nothing waiting. Anything you add without a time lands here."),
    ).toBeVisible();
  });

  test("drag a Not scheduled yet row to 2pm on Today: a block there after reload", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "mouse drags are desktop-only");
    await signInInNewYork(page);
    const date = tomorrow();
    await page.goto(`/?date=${date}`);
    await addToInbox(page, "Water the plants");

    const list = page.getByRole("region", { name: "Not scheduled yet" });
    const grip = list.getByRole("img", { name: "Drag Water the plants onto the calendar" });
    const column = timeline(page).locator(`[data-day="${date}"]`);
    const x = (await column.boundingBox())!.x + 150;
    const y = (await yOnToday(page, 14 * 60)) + 2; // 2 px into the slot: it snaps to 2pm
    const from = (await grip.boundingBox())!;
    await mouseDrag(page, { x: from.x + from.width / 2, y: from.y + from.height / 2 }, { x, y });
    await expect(toast(page, "Scheduled: Water the plants, ")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(
      timeline(page).getByRole("button", { name: /^Water the plants, 2pm to 3pm/ }),
    ).toBeVisible();
    await expect(list.getByText("Everything has a time.")).toBeVisible();
  });
});

test.describe("Due from Canvas", () => {
  // The Canvas fixture writes its dates in UTC; a UTC browser keeps the profile zone at UTC.
  test.use({ timezoneId: "UTC" });
  const DUE_TODAY = "Problem Set 7 [MATH-221-01]";

  test("Schedule a Canvas task, check it off, Undo: it's back", async ({ page }) => {
    await signIn(page);
    await page.goto("/settings/connections");
    const canvas = page.getByRole("region", { name: "Canvas" });
    const connect = canvas.getByRole("button", { name: "Connect Canvas" });
    await expect(connect).toBeEnabled();
    await connect.click();
    await canvas
      .getByLabel("Calendar Feed link")
      .fill("https://canvas.test/feeds/calendars/user_e2e.ics");
    await canvas.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(canvas.getByText(/^Synced/)).toBeVisible({ timeout: 15_000 });

    await page.goto("/");
    await calendarHydrated(page);
    const due = page.getByRole("region", { name: "Due from Canvas" });
    const row = due.getByRole("listitem").filter({ hasText: DUE_TODAY });
    await row.getByRole("button", { name: "Schedule" }).click();
    await expect(toast(page, `Scheduled: ${DUE_TODAY}, `)).toBeVisible({ timeout: 15_000 });
    await expect(row).toContainText("Working on it ");

    await page.reload();
    await calendarHydrated(page);
    await expect(row).toContainText("Working on it ");
    await row.getByRole("button", { name: `Done: ${DUE_TODAY}` }).click();
    const done = toast(page, `Done: ${DUE_TODAY}`);
    await expect(done).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveCount(0);

    await done.getByRole("button", { name: "Undo" }).click();
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    await page.reload();
    await expect(row).toContainText("Working on it ");
  });
});

test.describe("Today's layout", () => {
  test.use({ timezoneId: "Asia/Tokyo", viewport: { width: 1440, height: 900 } });

  test("the timeline fills the page height and a long side column scrolls on its own", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "the two-column layout is desktop");
    const owner = await signInInNewYork(page);
    const rows = Array.from({ length: 14 }, (_, i) => ({
      owner_id: owner,
      title: `Layout task ${i + 1}`,
      status: "todo",
      source: "orbit",
    }));
    expect((await adminClient().from("tasks").insert(rows)).error).toBeNull();

    await page.goto("/");
    await calendarHydrated(page);
    await expect(page.getByText("Layout task 14")).toBeAttached();
    const box = (await timeline(page).boundingBox())!;
    const addBar = (await page.getByLabel("Add something or ask Orbit").boundingBox())!;
    // The timeline runs down to just above the add bar, and the page itself doesn't scroll.
    expect(addBar.y - (box.y + box.height)).toBeLessThan(40);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1),
    ).toBe(true);
    const side = page.locator("aside").filter({ hasText: "Not scheduled yet" });
    expect(await side.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("today-layout.png") });
  });
});
