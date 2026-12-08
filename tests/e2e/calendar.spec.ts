import { expect, test } from "@playwright/test";
import { signIn } from "./helpers/sign-in";

// A UTC browser keeps the first-run profile zone at UTC, so "today" is the same day here and there.
test.use({ timezoneId: "UTC" });

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayTitle = (ms: number) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(ms);

test('with nothing connected, Today shows the timeline and "Nothing planned."', async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(dayTitle(Date.now()));
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText("8am", { exact: true })).toBeVisible();
  await expect(page.getByText("Nothing planned.")).toBeVisible();
});

test("with nothing connected, Week shows 7 days", async ({ page }) => {
  await signIn(page);
  await page.goto("/week");
  await expect(page.getByRole("link", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+$/ })).toHaveCount(
    7,
  );
});

test("‹ and › move Today by a day and the URL follows; Back returns", async ({ page }) => {
  await signIn(page);
  const now = Date.now();
  const heading = page.getByRole("heading", { level: 1 });
  await page.getByRole("link", { name: "Next day" }).click();
  await expect(page).toHaveURL(`/?date=${isoDay(now + DAY_MS)}`);
  await expect(heading).toHaveText(dayTitle(now + DAY_MS));
  await page.getByRole("link", { name: "Previous day" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "Previous day" }).click();
  await expect(heading).toHaveText(dayTitle(now - DAY_MS));
  await page.goBack();
  await expect(page).toHaveURL("/");
  await expect(heading).toHaveText(dayTitle(now));
});

test("Week › then a day name opens that day on Today", async ({ page }) => {
  await signIn(page);
  await page.goto("/week");
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/\/week\?start=\d{4}-\d{2}-\d{2}$/);
  const start = new URL(page.url()).searchParams.get("start") ?? "";
  await page
    .getByRole("link", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+$/ })
    .first()
    .click();
  await expect(page).toHaveURL(`/?date=${start}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(dayTitle(Date.parse(start)));
});

test("Month opens; a day opens Today for that date", async ({ page }) => {
  await signIn(page);
  await page.goto("/week");
  await page.getByRole("link", { name: "Month", exact: true }).click();
  const month = isoDay(Date.now()).slice(0, 7);
  await expect(page).toHaveURL(`/week?view=month&month=${month}`);
  await expect(
    page.getByText("Exams, deadlines and big events. Open a day for the rest."),
  ).toBeVisible();
  const fifteenth = Date.parse(`${month}-15`);
  await page.getByRole("link", { name: new RegExp(`^${dayTitle(fifteenth)}`) }).click();
  await expect(page).toHaveURL(`/?date=${month}-15`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(dayTitle(fifteenth));
});

test("/?date=nonsense shows today", async ({ page }) => {
  await signIn(page);
  await page.goto("/?date=nonsense");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(dayTitle(Date.now()));
  await expect(page.getByRole("link", { name: "Today", exact: true })).toHaveCount(1); // the tab only
});
