import { expect, type Page } from "@playwright/test";
import setupSupabaseEnv from "../../integration/global-setup";
import { adminClient } from "../../integration/helpers";
import { signIn } from "./sign-in";

export const ZONE = "America/New_York";
export const DAY_MS = 86_400_000;
export const dateIn = (zone: string, ms = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(ms);
/** `date` plus `days`, as a date. */
export const addDays = (date: string, days: number) =>
  dateIn("UTC", Date.parse(date) + days * DAY_MS);
// Tomorrow, not today: the timeline opens at the first block instead of at the current time.
export const tomorrow = () => addDays(dateIn(ZONE), 1);
/** Next week's Monday (a Monday week, the default): a week ahead opens at the first block, not now. */
export function nextMonday(): string {
  const today = dateIn(ZONE);
  return addDays(today, 7 - ((new Date(Date.parse(today)).getUTCDay() + 6) % 7));
}

/**
 * Waits until first run has saved the browser zone (Tokyo), then opens Account settings; otherwise
 * first run can land after (and undo) the test's choice. Polls the database, not the page: a reload
 * drops first run's request while it waits behind the sync request, so on a slow machine it never goes out.
 */
export async function openAccountAfterFirstRun(page: Page, email: string) {
  setupSupabaseEnv();
  const name = email.split("@")[0]!; // the sign-up trigger's default name
  await expect
    .poll(
      async () =>
        (await adminClient().from("profiles").select("time_zone").eq("display_name", name).single())
          .data?.time_zone,
      { timeout: 30_000 },
    )
    .toBe("Asia/Tokyo");
  await page.goto("/settings/account");
}

/** Signs in a new user, sets their profile zone to New York and returns their profile id. */
export async function signInInNewYork(page: Page): Promise<string> {
  const email = await signIn(page);
  await openAccountAfterFirstRun(page, email);
  const zone = page.getByLabel("Time zone");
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

/**
 * The instant of New York wall time `time` ("14:00") on `date`, EST or EDT as that day has it.
 * shortcut: a time inside the spring-forward gap (2-3am) comes out an hour off; seeds stay in the day.
 */
export function newYorkTime(date: string, time: string): string {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  const wall = Date.parse(
    `${new Date(asUtc).toLocaleString("sv-SE", { timeZone: ZONE }).replace(" ", "T")}Z`,
  );
  return new Date(asUtc - (wall - asUtc)).toISOString();
}

/**
 * Seeds an event on `date` with the service role, from `from` to `to` New York wall time (by
 * default 2pm to 3pm, all year). A `recurrence` ("RRULE:...") makes it a series starting on `date`.
 */
export async function seed(
  owner: string,
  title: string,
  date: string,
  from = "14:00",
  to = "15:00",
  recurrence?: string,
) {
  const seeded = await adminClient()
    .from("events")
    .insert({
      owner_id: owner,
      title,
      start_at: newYorkTime(date, from),
      end_at: newYorkTime(date, to),
      time_zone: ZONE,
      ...(recurrence && { recurrence }),
    });
  expect(seeded.error).toBeNull();
}

export const toast = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: text });
export const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
/** A server action call (event saves go through the editor's actions). */
export const isAction = (r: { method(): string; headers(): Record<string, string> }) =>
  r.method() === "POST" && "next-action" in r.headers();

/**
 * Clicks until the editor opens on `title` ("" for a new event). A click before the page hydrates
 * does nothing, and one during the timeline's first scroll can land on empty time instead.
 */
export async function openEditor(
  page: Page,
  title: string,
  click: () => Promise<void>,
  start?: string,
) {
  await expect(async () => {
    await click();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(title, { timeout: 3000 });
    if (start) await expect(page.getByLabel("Start time")).toHaveValue(start, { timeout: 100 });
  }).toPass();
}

/** The viewport y of `minute` on Today (1 px a minute), from the 2pm label's line. */
export async function yOnToday(page: Page, minute: number): Promise<number> {
  const twoPm = timeline(page).getByText("2pm", { exact: true });
  // Centered: a pointer within 40 px of the timeline's edge would auto-scroll it mid-drag.
  await twoPm.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await twoPm.boundingBox())!;
  // The label sits 9 px above its line and is 16 px tall: its middle is 1 px above the line.
  return box.y + box.height / 2 + 1 + (minute - 14 * 60);
}

export async function mouseDrag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
