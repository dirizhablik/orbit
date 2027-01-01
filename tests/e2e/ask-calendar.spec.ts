import { expect, test, type Page } from "@playwright/test";
import { adminClient } from "../integration/helpers";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import {
  addDays,
  isAction,
  openEditor,
  newYorkTime,
  signInInNewYork,
  timeline,
  tomorrow,
  ZONE,
} from "./helpers/calendar";

// Stage 7d: answers on the calendar, plans, the saved chat. The app talks to the fake AI
// (tests/e2e/fixtures/fake-ai-server.mjs). The profile zone (New York) differs from the browser's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 120_000 });

const db = () => adminClient();
const PLAN_MESSAGE = "Move Gym to the morning and study in its place.";

async function aiOn(owner: string) {
  const { error } = await db().from("profiles").update({ ai_enabled: true }).eq("id", owner);
  expect(error).toBeNull();
}

/** Opens the Ask Orbit sheet, clicking until it opens (a click before hydration does nothing). */
async function openAsk(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Ask Orbit" });
  await expect(async () => {
    await page.getByRole("button", { name: "Ask Orbit" }).click({ timeout: 1000 });
    await expect(sheet).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return sheet;
}

async function ask(page: Page, question: string) {
  const sheet = page.getByRole("dialog", { name: "Ask Orbit" });
  if (!(await sheet.isVisible())) await openAsk(page);
  await sheet.getByLabel("Ask about your time").fill(question);
  await sheet.getByRole("button", { name: "Ask", exact: true }).click();
  return sheet;
}

/** The first Saturday from tomorrow on: inside the AI's two-week window. */
function nextSaturday(): string {
  const from = tomorrow();
  return addDays(from, (6 - new Date(Date.parse(from)).getUTCDay() + 7) % 7);
}

/** The Monday of `date`'s week (Monday weeks, the default). */
const mondayOf = (date: string) =>
  addDays(date, -((new Date(Date.parse(date)).getUTCDay() + 6) % 7));

/**
 * An event in the area of the same name, New York wall time. Sorted by hand, so the area guess on
 * open has nothing to do: a guess is a calendar change, which would freeze a live answer.
 */
async function seedSorted(owner: string, title: string, date: string, from: string, to: string) {
  const area = await db()
    .from("life_areas")
    .select("id")
    .eq("owner_id", owner)
    .eq("name", title)
    .single();
  expect(area.error).toBeNull();
  const { error } = await db()
    .from("events")
    .insert({
      owner_id: owner,
      title,
      start_at: newYorkTime(date, from),
      end_at: newYorkTime(date, to),
      time_zone: ZONE,
      life_area_id: area.data!.id,
      area_set_by_user: true,
    });
  expect(error).toBeNull();
}

/** A Gym hour on Saturday afternoon, clear of the default meals: the fake AI's plan moves it. */
async function seedGym(owner: string) {
  const saturday = nextSaturday();
  await seedSorted(owner, "Gym", saturday, "15:00", "16:00");
  return saturday;
}

/** The box of a ghost inside the viewport, once one is there. */
async function ghostInView(page: Page) {
  const inView = async () => {
    const { width, height } = page.viewportSize()!;
    for (const ghost of await page.locator("[data-add-ghost]").all()) {
      const box = await ghost.boundingBox();
      if (
        box &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= width &&
        box.y + box.height <= height
      )
        return box;
    }
    return null;
  };
  await expect.poll(async () => (await inView()) !== null, { timeout: 15_000 }).toBe(true);
  return (await inView())!;
}

test("plan my saturday asked from Settings: the calendar goes to Saturday and a ghost shows beside the answer", async ({
  page,
  isMobile,
}) => {
  const owner = await signInInNewYork(page);
  await aiOn(owner);
  const saturday = await seedGym(owner);

  await page.goto("/settings");
  const sheet = await ask(page, "plan my saturday");
  await expect(page).toHaveURL(
    isMobile ? `/?date=${saturday}` : `/week?start=${mondayOf(saturday)}`,
    { timeout: 15_000 },
  );
  const ghost = await ghostInView(page);
  if (isMobile) {
    // The answer folds into the bar, so the day shows above it.
    const bar = sheet.getByRole("region", { name: "Answer" });
    await expect(bar.getByRole("button", { name: "Show answer: 2 changes" })).toBeVisible();
    expect(ghost.y + ghost.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
  } else {
    await expect(sheet.getByText(PLAN_MESSAGE)).toBeVisible();
    expect(ghost.x + ghost.width).toBeLessThanOrEqual((await sheet.boundingBox())!.x);
  }
});

test("a reload keeps the chat: the answer comes back as text, with nothing to apply", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  await aiOn(owner);
  await seedGym(owner);

  await page.goto("/");
  await ask(page, "plan my saturday");
  // Live, it offers Apply all: in the sheet on a laptop, in the bar on a phone.
  await expect(page.getByRole("button", { name: "Apply all" })).toBeVisible({ timeout: 15_000 });

  await page.reload();
  const sheet = await openAsk(page);
  await expect(sheet.getByText("plan my saturday", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByText(PLAN_MESSAGE)).toBeVisible();
  await expect(sheet.getByText("Ask again to use this plan.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
});

test("party or rehearse: two plans, and choosing the second shows its ghost instead", async ({
  page,
  isMobile,
}) => {
  const owner = await signInInNewYork(page);
  await aiOn(owner);
  // No heavy work after 11pm, not the default 10pm: the evening is free up to the wind-down.
  const routine = { ...DEFAULT_ROUTINE, heavyAfter: 23 * 60 };
  const { error } = await db()
    .from("routine_settings")
    .upsert({ owner_id: owner, settings: routine });
  expect(error).toBeNull();

  await page.goto("/");
  const sheet = await ask(page, "party or rehearse");
  const ghost = (title: string) => page.locator("[data-add-ghost]", { hasText: title });
  await expect(ghost("Party")).toHaveCount(1, { timeout: 15_000 });
  await expect(ghost("Rehearse")).toHaveCount(0);

  // On a phone the answer is folded into the bar: it opens to show the plans.
  if (isMobile) await sheet.getByRole("button", { name: /^Show answer/ }).click();
  const party = sheet.getByRole("button", { name: "Go to the party" });
  const rehearse = sheet.getByRole("button", { name: "Stay in and rehearse" });
  await expect(party).toHaveAttribute("aria-pressed", "true");
  await expect(rehearse).toHaveAttribute("aria-pressed", "false");

  await rehearse.click();
  await expect(rehearse).toHaveAttribute("aria-pressed", "true");
  await expect(ghost("Rehearse")).toHaveCount(1);
  await expect(ghost("Party")).toHaveCount(0);
});

test("Clear chat deletes the saved chat: after a reload the thread is empty and the chips show", async ({
  page,
}) => {
  const owner = await signInInNewYork(page);
  await aiOn(owner);

  await page.goto("/");
  const sheet = await ask(page, "what did I ask");
  await expect(sheet.getByText("This is your first question.")).toBeVisible({ timeout: 15_000 });

  await sheet.getByRole("button", { name: "Clear chat" }).click();
  const confirm = page.getByRole("dialog", {
    name: "Delete the whole chat? This can't be undone.",
  });
  await confirm.getByRole("button", { name: "Delete" }).click();
  // The thread empties only once the server has deleted the chat.
  await expect(sheet.getByText("what did I ask")).toHaveCount(0);

  await page.reload();
  const reopened = await openAsk(page);
  await expect(reopened.getByRole("button", { name: "Plan my day" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(reopened.getByText("what did I ask")).toHaveCount(0);
  await expect(reopened.getByText("This is your first question.")).toHaveCount(0);
});

test("a hand edit through the calendar freezes the live plan", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor beside the open sheet is a laptop layout");
  const owner = await signInInNewYork(page);
  await aiOn(owner);
  const saturday = await seedGym(owner);
  // Another event that day, clear of the plan's changes, to edit by hand.
  await seedSorted(owner, "School", saturday, "13:00", "14:00");

  await page.goto(`/?date=${saturday}`);
  const sheet = await ask(page, "plan my saturday");
  await expect(sheet.getByRole("button", { name: "Apply all" })).toBeVisible({ timeout: 15_000 });

  const school = timeline(page).getByRole("button", { name: /^School, / });
  await openEditor(page, "School", () => school.click());
  await page.getByLabel("Title", { exact: true }).fill("School trip");
  const saved = page.waitForResponse((r) => isAction(r.request()));
  await page.keyboard.press("Escape");
  expect((await saved).ok()).toBe(true);

  await expect(sheet.getByText("Your calendar changed. Ask again to use this plan.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByRole("button", { name: "Apply all" })).toHaveCount(0);
});
