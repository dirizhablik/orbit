import { expect, test, type Page } from "@playwright/test";
import setupSupabaseEnv from "../integration/global-setup";
import { adminClient } from "../integration/helpers";
import { calendarHydrated } from "./helpers/hydrated";
import { signIn } from "./helpers/sign-in";

// The profile zone (New York) differs from the browser's (Tokyo): drops must land in the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 60_000 });

const ZONE = "America/New_York";
const DAY_MS = 86_400_000;
const dateIn = (zone: string, ms = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(ms);
// Tomorrow, not today: the timeline opens at the first block instead of at the current time.
const tomorrow = () => dateIn("UTC", Date.parse(dateIn(ZONE)) + DAY_MS);

/** Signs in a new user, sets their profile zone to New York and returns their profile id. */
async function signInInNewYork(page: Page): Promise<string> {
  const email = await signIn(page);
  // First run adopts the browser zone; wait for it, or it can land after (and undo) our choice.
  const zone = page.getByLabel("Time zone");
  await expect(async () => {
    await page.goto("/settings/account");
    await expect(zone).toHaveValue("Asia/Tokyo", { timeout: 1000 });
  }).toPass();
  await zone.selectOption(ZONE);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  setupSupabaseEnv();
  const profile = await adminClient()
    .from("profiles")
    .select("id")
    .eq("display_name", email.split("@")[0]!) // the sign-up trigger's default name
    .single();
  expect(profile.error).toBeNull();
  return profile.data!.id;
}

/** Seeds an event on `date` with the service role; by default 2pm to 3pm New York (EST, so 19:00Z). */
async function seed(owner: string, title: string, date: string, from = "19:00", to = "20:00") {
  const seeded = await adminClient()
    .from("events")
    .insert({
      owner_id: owner,
      title,
      start_at: `${date}T${from}:00Z`,
      end_at: `${date}T${to}:00Z`,
      time_zone: ZONE,
    });
  expect(seeded.error).toBeNull();
}

const toast = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
/** A server action call (event saves go through the editor's actions). */
const isAction = (r: { method(): string; headers(): Record<string, string> }) =>
  r.method() === "POST" && "next-action" in r.headers();

/** The viewport y of `minute` on Today (1 px a minute), from the 2pm label's line. */
async function yOnToday(page: Page, minute: number): Promise<number> {
  const twoPm = timeline(page).getByText("2pm", { exact: true });
  // Centered: a pointer within 40 px of the timeline's edge would auto-scroll it mid-drag.
  await twoPm.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await twoPm.boundingBox())!;
  // The label sits 9 px above its line and is 16 px tall: its middle is 1 px above the line.
  return box.y + box.height / 2 + 1 + (minute - 14 * 60);
}

async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

/** Touch through CDP (Chromium): Playwright's touchscreen can only tap, not hold or drag. */
async function touch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  const wait = (ms: number) => page.evaluate((t) => new Promise((r) => setTimeout(r, t)), ms);
  return {
    /** Down at (x, y), wait `holdMs` (then `held`), move by `dy` in steps, then lift. */
    async gesture(
      x: number,
      y: number,
      { holdMs = 0, held = async () => {}, dy = 0, steps = 10, stepMs = 16 } = {},
    ) {
      await send("touchStart", x, y);
      if (holdMs) await wait(holdMs);
      await held();
      for (let i = 1; i <= (dy ? steps : 0); i++) {
        await send("touchMove", x, y + (dy * i) / steps);
        await wait(stepMs);
      }
      await send("touchEnd");
    },
    wait,
  };
}

test.describe("mouse", () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, "mouse drags are desktop-only"));

  test("Today: drag 2pm to 3:15pm on empty time, type a title, Escape: kept after reload", async ({
    page,
  }) => {
    await signInInNewYork(page);
    const date = tomorrow();
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const column = timeline(page).locator(`[data-day="${date}"]`);
    const x = (await column.boundingBox())!.x + 150;
    // 2 px into each slot: the snap rounds both ends to the quarter hour they're in.
    await mouseDrag(
      page,
      { x, y: (await yOnToday(page, 14 * 60)) + 2 },
      { x, y: (await yOnToday(page, 15 * 60 + 15)) + 2 },
    );
    await expect(page.getByLabel("Start time")).toHaveValue("14:00");
    await expect(page.getByLabel("End time")).toHaveValue("15:15");
    await expect(page.getByPlaceholder("Add title")).toBeFocused();
    await page.keyboard.type("Study block");
    await page.keyboard.press("Escape");
    await expect(toast(page, "Event added")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(
      timeline(page).getByRole("button", { name: /^Study block, 2pm to 3:15pm/ }),
    ).toBeVisible();
  });

  test("Week: drag Gym from Tuesday to Thursday, then Undo: back on Tuesday", async ({ page }) => {
    const owner = await signInInNewYork(page);
    // A Monday week (the default); a week ahead, so it opens at the first block, not at now.
    const today = Date.parse(dateIn(ZONE));
    const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS + 7 * DAY_MS;
    const [tuesday, thursday] = [1, 3].map((d) => dateIn("UTC", monday + d * DAY_MS));
    await seed(owner, "Gym", tuesday!);

    await page.goto(`/week?start=${dateIn("UTC", monday)}`);
    await calendarHydrated(page);
    const week = page.getByRole("region", { name: "Week timeline" });
    const gym = week.getByRole("button", { name: /^Gym, / });
    const on = (date: string) => week.locator(`[data-day="${date}"]`).getByRole("button");
    const block = (await gym.boundingBox())!;
    const target = (await week.locator(`[data-day="${thursday}"]`).boundingBox())!;
    const y = block.y + block.height / 2;
    await mouseDrag(page, { x: block.x + 10, y }, { x: target.x + 20, y });
    await expect(toast(page, "Moved Gym to Thu 2pm")).toBeVisible({ timeout: 15_000 });
    await expect(on(thursday!).filter({ hasText: "Gym" })).toBeVisible();

    const undone = page.waitForResponse((r) => isAction(r.request()));
    await toast(page, "Moved Gym to Thu 2pm").getByRole("button", { name: "Undo" }).click();
    expect((await undone).ok()).toBe(true);
    await page.reload();
    await expect(on(tuesday!).filter({ hasText: "Gym" })).toBeVisible();
    await expect(on(thursday!)).toHaveCount(0);
  });

  test("Today: after dragging a block, one drawn inside it stays on top", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Databases", date, "19:00", "22:00"); // 2pm to 5pm
    await seed(owner, "Gym", date, "20:00", "21:00"); // 3pm to 4pm: inside, drawn over it
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const databases = timeline(page).getByRole("button", { name: /^Databases, / });
    const gym = timeline(page).getByRole("button", { name: /^Gym, / });
    await yOnToday(page, 14 * 60); // centers the timeline
    const box = (await databases.boundingBox())!;
    const from = { x: box.x + 20, y: box.y + 20 };
    await mouseDrag(page, from, { ...from, y: from.y + 30 });
    await expect(toast(page, "Moved Databases to 2:30pm")).toBeVisible({ timeout: 15_000 });

    // The dragged block keeps focus (a press focuses a button), which must not lift it over Gym.
    const g = (await gym.boundingBox())!;
    const onTop = () =>
      page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest("[data-event-block]")
            ?.getAttribute("aria-label"),
        { x: g.x + g.width / 2, y: g.y + g.height / 2 },
      );
    expect(await onTop()).toMatch(/^Gym, /);

    // Keyboard focus still lifts it, so its focus ring is never hidden under a neighbour.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(databases).toBeFocused();
    expect(await onTop()).toMatch(/^Databases, /);
  });

  test("Today: drag the bottom edge 30 minutes down: the new end is kept", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Databases", date);
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const handle = timeline(page).locator("[data-resize-handle]");
    await yOnToday(page, 15 * 60); // centers the timeline first
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // The drag's length snaps, not where it ends: 30 px is 30 minutes at 1 px a minute.
    await mouseDrag(page, { x, y }, { x, y: y + 30 });
    await expect(toast(page, "Databases now ends at 3:30pm")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(
      timeline(page).getByRole("button", { name: /^Databases, 2pm to 3:30pm/ }),
    ).toBeVisible();
  });
});

test.describe("touch", () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, "touch runs on the Pixel 7 project"));

  test("a swipe scrolls the timeline and saves nothing", async ({ page }) => {
    await signInInNewYork(page);
    await page.goto(`/?date=${tomorrow()}`);
    await calendarHydrated(page);
    const scroller = timeline(page);
    const column = scroller.locator("[data-day]");
    await expect(column).toBeVisible();
    const box = (await scroller.boundingBox())!;
    const actions: string[] = [];
    page.on("request", (r) => {
      if (isAction(r)) actions.push(r.url());
    });
    const fingers = await touch(page);
    const scrolled = () => scroller.evaluate((el) => el.scrollTop);

    const before = await scrolled();
    // 200 px up in about 160 ms: well past the 10 px slop long before the 500 ms hold. From
    // 300 px down (the timeline is at least 320 px tall), not its bottom, which can be off screen.
    await fingers.gesture(box.x + box.width / 2, box.y + 300, { dy: -200 });
    await expect.poll(scrolled).not.toBe(before);
    await fingers.wait(800); // past the hold and the click swallow
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
    await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
    expect(actions).toEqual([]);
  });

  test("hold Gym and release in place: nothing opens", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Gym", date);
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const gym = timeline(page).getByRole("button", { name: /^Gym, 2pm to 3pm/ });
    await gym.scrollIntoViewIfNeeded();
    const box = (await gym.boundingBox())!;
    const fingers = await touch(page);

    const ghost = page.locator("[data-drag-ghost]");
    await fingers.gesture(box.x + box.width / 2, box.y + box.height / 3, {
      holdMs: 600,
      held: () => expect(ghost).toHaveCount(1), // the hold lifted it
    });
    await fingers.wait(800); // past the touch click swallow, so a late click would have landed
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
    await expect(ghost).toHaveCount(0);
  });

  test("hold Gym for 600 ms, drag 60 px down: it moves to 3pm", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Gym", date);
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const gym = timeline(page).getByRole("button", { name: /^Gym, / });
    await gym.scrollIntoViewIfNeeded();
    const box = (await gym.boundingBox())!;
    const fingers = await touch(page);
    // A third of the way down: clear of the bottom 12 px, where a hold resizes.
    await fingers.gesture(box.x + box.width / 2, box.y + box.height / 3, { holdMs: 600, dy: 60 });
    await expect(toast(page, "Moved Gym to 3pm")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(timeline(page).getByRole("button", { name: /^Gym, 3pm to 4pm/ })).toBeVisible();
  });
});
