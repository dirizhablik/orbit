import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { adminClient } from "../integration/helpers";
import {
  isAction,
  mouseDrag,
  newYorkTime,
  seed,
  signInInNewYork,
  timeline,
  toast,
  tomorrow,
  ZONE,
} from "./helpers/calendar";
import { calendarHydrated } from "./helpers/hydrated";

// The profile zone (New York) differs from the browser's (Tokyo): basics and leave times use the profile's.
test.use({ timezoneId: "Asia/Tokyo" });
test.describe.configure({ timeout: 60_000 });

/** An Orbit event at a place, 9am-style wall times in New York. */
async function seedAt(
  owner: string,
  title: string,
  date: string,
  from: string,
  to: string,
  location: string,
) {
  const { error } = await adminClient()
    .from("events")
    .insert({
      owner_id: owner,
      title,
      location,
      start_at: newYorkTime(date, from),
      end_at: newYorkTime(date, to),
      time_zone: ZONE,
    });
  expect(error).toBeNull();
}

const meal = (page: Page, name: string) =>
  timeline(page).getByRole("button", { name: new RegExp(`^${name},`) });

test.describe("autopilot basics on Today", () => {
  test("a class 12:00-13:30 pushes Lunch after it, labelled Moved from 12:30pm", async ({
    page,
  }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Algebra", date, "12:00", "13:30");
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    await expect(meal(page, "Lunch")).toHaveAccessibleName(
      "Lunch, 1:30pm, Moved from 12:30pm, until 2pm",
    );
  });

  test("a moved lunch and a late dinner have no axe violations", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Algebra", date, "12:00", "13:30");
    await seed(owner, "Rehearsal", date, "17:00", "21:00");
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    await expect(meal(page, "Dinner")).toHaveAccessibleName(/Late dinner, after Rehearsal/);
    // Only the basics: event cards' own contrast and name issues are not this test's concern.
    const results = await new AxeBuilder({ page })
      .include("[data-basic]")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  test("dragging an Orbit event onto dinner's time moves dinner", async ({ page, isMobile }) => {
    test.skip(isMobile, "mouse drags are desktop-only");
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seed(owner, "Rehearsal", date, "17:00", "18:00");
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    await expect(meal(page, "Dinner")).toHaveAccessibleName(/^Dinner, 6:30pm, until 7pm/);

    // Centered on 5pm: a pointer within 40 px of the timeline's edge would auto-scroll it mid-drag.
    await timeline(page)
      .getByText("5pm", { exact: true })
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    const box = (await timeline(page)
      .getByRole("button", { name: /^Rehearsal, / })
      .boundingBox())!;
    const from = { x: box.x + 20, y: box.y + 20 };
    await mouseDrag(page, from, { ...from, y: from.y + 90 }); // 5pm to 6:30pm
    await expect(toast(page, "Moved Rehearsal to 6:30pm")).toBeVisible({ timeout: 15_000 });
    await expect(meal(page, "Dinner")).not.toHaveAccessibleName(/^Dinner, 6:30pm/);
    await expect(meal(page, "Dinner")).toHaveAccessibleName(/^Dinner, 6pm, until 6:30pm/);
  });

  test("tap Lunch, Skipped: toast with Undo; Undo leaves it not skipped after reload", async ({
    page,
  }) => {
    await signInInNewYork(page);
    const date = tomorrow();
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const lunch = meal(page, "Lunch");
    await expect(async () => {
      await lunch.click();
      await page
        .getByRole("dialog", { name: "Lunch" })
        .getByRole("button", { name: "Skipped" })
        .click({ timeout: 1000 });
    }).toPass();
    await expect(toast(page, "Lunch skipped")).toBeVisible({ timeout: 15_000 });
    await expect(lunch).toHaveAccessibleName(/, skipped$/);

    const undone = page.waitForResponse((r) => isAction(r.request()));
    await toast(page, "Lunch skipped").getByRole("button", { name: "Undo" }).click();
    expect((await undone).ok()).toBe(true);
    await page.reload();
    await expect(meal(page, "Lunch")).toBeVisible();
    await expect(meal(page, "Lunch")).not.toHaveAccessibleName(/skipped/);
  });

  test("back to back in different buildings: the second shows when to leave", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    await seedAt(owner, "Algebra", date, "09:00", "10:00", "Richards Hall 310");
    await seedAt(owner, "Study group", date, "10:30", "11:30", "Snell Library");
    await seedAt(owner, "Review", date, "13:00", "14:00", "Richards Hall 310");
    await seedAt(owner, "Seminar", date, "14:05", "15:00", "Snell Library");
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);
    const block = (title: string) =>
      timeline(page).getByRole("button", { name: new RegExp(`^${title}, `) });
    // Places are saved as the day renders, so the first load has none: reload until they are used.
    await expect(async () => {
      await page.reload();
      await expect(block("Study group")).toContainText("Leave 10:15am, about 15 min", {
        timeout: 2000,
      });
    }).toPass({ timeout: 20_000 });
    await expect(block("Seminar")).toContainText("Leave 1:50pm, you'd be late");
  });
});

test.describe("From Orbit", () => {
  test("a notice with a fix: End Lab earlier, then Undo restores its end", async ({ page }) => {
    const owner = await signInInNewYork(page);
    const date = tomorrow();
    // Lab covers dinner's whole window; Concert right after leaves no room for a late dinner.
    await seed(owner, "Lab", date, "16:30", "20:45");
    await seed(owner, "Concert", date, "21:00", "23:00");
    await page.goto(`/?date=${date}`);
    await calendarHydrated(page);

    const panel = page.getByRole("region", { name: "From Orbit" });
    const fix = panel.getByRole("button", { name: /^End Lab at .+, eat at / });
    // Other notices may come first: page until the dinner one shows.
    await expect(async () => {
      if (!(await fix.isVisible()))
        await panel.getByRole("button", { name: "Next message" }).click({ timeout: 500 });
      await expect(panel.getByText("There's no time for dinner today")).toBeVisible({
        timeout: 500,
      });
    }).toPass();
    await fix.click();
    await expect(toast(page, "Lab now ends at ")).toBeVisible({ timeout: 15_000 });

    // The fix's suggestion log can still be in flight here: wait for the Undo's own save.
    const undone = page.waitForResponse(
      (r) => isAction(r.request()) && (r.request().postData() ?? "").includes('"kind":"patch"'),
    );
    await toast(page, "Lab now ends at ").getByRole("button", { name: "Undo" }).click();
    expect((await undone).ok()).toBe(true);
    await page.reload();
    await expect(
      timeline(page).getByRole("button", { name: /^Lab, 4:30pm to 8:45pm/ }),
    ).toBeVisible();
  });
});
