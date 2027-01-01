import { expect, test, type Page } from "@playwright/test";
import { adminClient } from "../integration/helpers";
import {
  addDays,
  dateIn,
  newYorkTime,
  seed,
  signInInNewYork,
  toast,
  tomorrow,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The app talks to tests/e2e/fixtures/fake-ai-server.mjs (playwright.config.ts), never a real
// provider. The profile zone (New York) differs from the browser's (Tokyo).
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 120_000 });

const db = () => adminClient();

async function aiSwitch(owner: string, on: boolean) {
  const { error } = await db().from("profiles").update({ ai_enabled: on }).eq("id", owner);
  expect(error).toBeNull();
}

/** Asks in the Ask Orbit sheet, opening it first (a click before hydration does nothing). */
async function ask(page: Page, question: string) {
  const sheet = page.getByRole("dialog", { name: "Ask Orbit" });
  if (!(await sheet.isVisible())) {
    await calendarHydrated(page);
    await expect(async () => {
      await page.getByRole("button", { name: "Ask Orbit" }).click({ timeout: 1000 });
      await expect(sheet).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  }
  await sheet.getByLabel("Ask about your time").fill(question);
  await sheet.getByRole("button", { name: "Ask", exact: true }).click();
  return sheet;
}

/** The first Saturday from tomorrow on: inside the AI's two-week window. */
function nextSaturday(): string {
  const from = tomorrow();
  return addDays(from, (6 - new Date(Date.parse(from)).getUTCDay() + 7) % 7);
}

/** The owner's events by title, as stored. */
async function eventsOf(owner: string) {
  const { data, error } = await db()
    .from("events")
    .select("title, start_at, end_at")
    .eq("owner_id", owner)
    .order("title");
  expect(error).toBeNull();
  return data!.map((e) => ({
    title: e.title,
    start: new Date(e.start_at!).toISOString(),
    end: new Date(e.end_at!).toISOString(),
  }));
}

test("plan my saturday: the AI's plan previews, Apply all writes it, Undo takes it back and offers it again", async ({
  page,
  isMobile,
}) => {
  const owner = await signInInNewYork(page);
  await aiSwitch(owner, true);
  const saturday = nextSaturday();
  // Clear of the default meals (8:30, 12:30, 6:30pm), so its old time is free for Study.
  await seed(owner, "Gym", saturday, "15:00", "16:00");
  const gymAt = { start: newYorkTime(saturday, "15:00"), end: newYorkTime(saturday, "16:00") };

  // The Week grid is desktop-only; a phone shows the day.
  await page.goto(isMobile ? `/?date=${saturday}` : `/week?start=${saturday}`);
  const sheet = await ask(page, "plan my saturday");
  // On a phone the answer folds into a bar so the day shows: open it to see the cards.
  if (isMobile) await sheet.getByRole("button", { name: /^Show answer/ }).click();
  const study = sheet.getByRole("listitem", { name: /^Add Study, / });
  await expect(study).toContainText("Also: Move Gym to", { timeout: 15_000 });
  await expect(page.locator(`[data-day="${saturday}"] [data-add-ghost]`)).toHaveCount(2);

  await sheet.getByRole("button", { name: "Apply all" }).click();
  const applied = toast(page, "Applied 2 changes");
  await expect(applied).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-add-ghost]")).toHaveCount(0);
  await expect
    .poll(async () => (await eventsOf(owner)).find((e) => e.title === "Study"), {
      timeout: 15_000,
    })
    .toEqual({ title: "Study", ...gymAt });
  const gym = (await eventsOf(owner)).find((e) => e.title === "Gym")!;
  expect(gym.start).not.toBe(gymAt.start);
  expect(Date.parse(gym.end) - Date.parse(gym.start)).toBe(3_600_000);
  expect(dateIn(ZONE, Date.parse(gym.start))).toBe(saturday);

  // One Undo takes back the whole batch (a reload would drop the toast, so the store is checked).
  await applied.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() => eventsOf(owner), { timeout: 15_000 })
    .toEqual([{ title: "Gym", ...gymAt }]);
  // The answer hears of it: its cards are offered again, Study still taking the move along.
  await expect(sheet.getByRole("button", { name: "Apply all" })).toBeVisible();
  await expect(study).toContainText("Also: Move Gym to");
});

test("a follow-up remembers the first question", async ({ page }) => {
  const owner = await signInInNewYork(page);
  await aiSwitch(owner, true);
  await page.goto("/");
  const sheet = await ask(page, "plan my saturday");
  await expect(sheet.getByText("Saturday looks open.")).toBeVisible({ timeout: 15_000 });
  await ask(page, "what did I ask");
  await expect(sheet.getByText('You first asked: "plan my saturday"')).toBeVisible({
    timeout: 15_000,
  });
});

test("with the switch off, the built-in answers still work", async ({ page }) => {
  const owner = await signInInNewYork(page);
  await aiSwitch(owner, false);
  await page.goto("/");
  const sheet = await ask(page, "Plan my day");
  await expect(sheet.getByText("Nothing in your Inbox needs a time.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByText(/fake AI/i)).toHaveCount(0);
});
