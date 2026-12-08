import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import setupSupabaseEnv from "../integration/global-setup";
import { adminClient } from "../integration/helpers";
import { calendarHydrated } from "./helpers/hydrated";
import { signIn } from "./helpers/sign-in";

// The profile zone (New York) differs from the browser's (Tokyo): the calendar must use the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
// Each test signs in, sets the zone and loads several pages: more than the default 30 s on a busy machine.
test.describe.configure({ timeout: 60_000 });

const ZONE = "America/New_York";
const FIXTURE_FEED = "https://canvas.test/feeds/calendars/user_e2e.ics";
const CANVAS_EVENT = "Midterm review session [CHEM-110-01]";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const dateIn = (zone: string, ms = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(ms);

/** Signs in a new user and sets their profile zone to New York through Account settings. */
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
  return email;
}

/**
 * Clicks until the editor opens on `title` ("" for a new event). A click before the page hydrates
 * does nothing, and one during the timeline's first scroll can land on empty time instead.
 */
async function openEditor(page: Page, title: string, click: () => Promise<void>, start?: string) {
  await expect(async () => {
    await click();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(title, { timeout: 3000 });
    if (start) await expect(page.getByLabel("Start time")).toHaveValue(start, { timeout: 100 });
  }).toPass();
}

const toast = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

test("click empty time at 2pm, type a title, Escape: the event is there after reload", async ({
  page,
}) => {
  await signInInNewYork(page);
  await page.goto("/");
  const timeline = page.getByRole("region", { name: "Timeline" });
  const twoPm = timeline.getByText("2pm", { exact: true });
  await openEditor(
    page,
    "",
    async () => {
      await twoPm.scrollIntoViewIfNeeded();
      const box = (await twoPm.boundingBox())!;
      // 15 px below the 2pm line on a 1 px-per-minute timeline: 14:15, floored to 14:00.
      await page.mouse.click(box.x + 150, box.y + box.height / 2 + 15);
    },
    "14:00",
  );

  await page.getByPlaceholder("Add title").fill("Study block");
  await page.keyboard.press("Escape");
  await expect(toast(page, "Event added")).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect(timeline.getByRole("button", { name: /^Study block, 2pm to 3pm/ })).toBeVisible();
});

test("a click on empty time while a card is open only closes it", async ({ page, isMobile }) => {
  test.skip(isMobile, "the floating card and the mouse are desktop-only");
  const email = await signInInNewYork(page);
  setupSupabaseEnv();
  const admin = adminClient();
  const profile = await admin
    .from("profiles")
    .select("id")
    .eq("display_name", email.split("@")[0]!)
    .single();
  expect(profile.error).toBeNull();
  const date = dateIn(ZONE);
  const seeded = await admin.from("events").insert({
    owner_id: profile.data!.id,
    title: "Focus time",
    start_at: `${date}T19:00:00Z`, // 2pm in New York (EST)
    end_at: `${date}T20:00:00Z`,
    time_zone: ZONE,
  });
  expect(seeded.error).toBeNull();

  await page.goto(`/?date=${date}`);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await openEditor(page, "Focus time", () =>
    timeline.getByRole("button", { name: /^Focus time, / }).click(),
  );
  const elevenAm = timeline.getByText("11am", { exact: true });
  await elevenAm.scrollIntoViewIfNeeded();
  const box = (await elevenAm.boundingBox())!;
  await page.mouse.click(box.x + 150, box.y + box.height / 2 + 15);
  // Let any create the click started render before checking that none did.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-draft-block]")).toHaveCount(0);
});

test("an edited Canvas event keeps its edit after another sync", async ({ page }) => {
  await signInInNewYork(page);
  await page.goto("/settings/connections");
  const canvas = page.getByRole("region", { name: "Canvas" });
  const connect = canvas.getByRole("button", { name: "Connect Canvas" });
  await expect(connect).toBeEnabled();
  await connect.click();
  await canvas.getByLabel("Calendar Feed link").fill(FIXTURE_FEED);
  await canvas.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(canvas.getByText(/^Synced/)).toBeVisible({ timeout: 15_000 });

  // The fixture's event is at 15:00 UTC on the UTC date: morning of that date in New York.
  const eventDay = `/?date=${dateIn("UTC")}`;
  const event = page
    .getByRole("region", { name: "Timeline" })
    .getByRole("button", { name: new RegExp(`^${escape(CANVAS_EVENT)}, `) });
  await page.goto(eventDay);
  await openEditor(page, CANVAS_EVENT, () => event.click());
  await page.getByLabel("Location").fill("Room 210");
  await page.keyboard.press("Escape");
  await expect(toast(page, "Event updated")).toBeVisible({ timeout: 15_000 });

  // A Canvas re-sync skips items it has seen, so this only shows the edit survives the round trip.
  // The real guard against an import overwriting edits is in the integration tests
  // (event-editing.test.ts, orbit-events.test.ts).
  await page.goto("/settings/connections");
  const syncNow = page.getByRole("button", { name: "Sync now, Canvas" });
  await expect(syncNow).toBeEnabled();
  const synced = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/settings/connections"),
  );
  await syncNow.click();
  expect((await synced).ok()).toBe(true);

  await page.goto(eventDay);
  await openEditor(page, CANVAS_EVENT, () => event.click());
  await expect(page.getByLabel("Location")).toHaveValue("Room 210");
});

test("delete one date of a weekly series, then Undo; the card has no axe violations", async ({
  page,
}) => {
  const email = await signInInNewYork(page);

  // Seeded with the service role, in this test process only: weekly on Monday and Thursday from
  // this week's Monday, so two dates show in one Week view (a Monday week, the default).
  setupSupabaseEnv();
  const admin = adminClient();
  const profile = await admin
    .from("profiles")
    .select("id")
    .eq("display_name", email.split("@")[0]!) // the sign-up trigger's default name
    .single();
  expect(profile.error).toBeNull();
  const today = Date.parse(dateIn(ZONE));
  const monday = dateIn("UTC", today - ((new Date(today).getUTCDay() + 6) % 7) * 86_400_000);
  const seeded = await admin.from("events").insert({
    owner_id: profile.data!.id,
    title: "Weekly review",
    start_at: `${monday}T15:00:00Z`,
    end_at: `${monday}T16:00:00Z`,
    time_zone: ZONE,
    recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,TH",
  });
  expect(seeded.error).toBeNull();

  const review = page.getByRole("button", { name: /^Weekly review, / });

  // The card (the panel on a phone) on Monday's Today. Scoped to it: event blocks predate 3c-1
  // and have their own findings (time-text contrast, label-in-name), reported for a later stage.
  await page.goto(`/?date=${monday}`);
  await calendarHydrated(page);
  await openEditor(page, "Weekly review", () => review.click());
  await expect(page.getByText("Weekly on Monday and Thursday")).toBeVisible();
  const axe = await new AxeBuilder({ page })
    .include('[aria-label="Edit event"], [aria-label="Event details"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axe.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target.join(" ")) })),
  ).toEqual([]);
  expect(axe.passes.length).toBeGreaterThan(0); // the scope matched the card
  await page.keyboard.press("Escape"); // no change: no write

  await page.goto("/week");
  await calendarHydrated(page);
  await expect(review).toHaveCount(2);
  await openEditor(page, "Weekly review", () => review.first().click()); // Monday's
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(toast(page, "Event deleted")).toBeVisible({ timeout: 15_000 });
  await expect(review).toHaveCount(1); // only that date: Thursday's stays

  await toast(page, "Event deleted").getByRole("button", { name: "Undo" }).click();
  await expect(review).toHaveCount(2, { timeout: 15_000 });
  await page.reload(); // the server has it back, not just the screen
  await expect(review).toHaveCount(2);
});
