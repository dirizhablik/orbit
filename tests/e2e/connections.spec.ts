import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers/sign-in";

// The Canvas fixture server (canvas-feed-server.mjs) writes its dates in UTC; a UTC browser makes
// first run keep the profile zone at UTC, so "today" means the same day on both sides.
test.use({ timezoneId: "UTC" });

const FIXTURE_FEED = "https://canvas.test/feeds/calendars/user_e2e.ics";
const DUE_TODAY = "Problem Set 7 [MATH-221-01]";
const EVENT_TODAY = "Midterm review session [CHEM-110-01]";
const DUE_LATER = "Reading response [HIST-105-02]";
const NOT_CONNECTED = "Connect your calendar in Settings to see your day here.";

async function openCanvasForm(page: Page) {
  await page.goto("/settings/connections");
  const canvas = page.getByRole("region", { name: "Canvas" });
  const connect = canvas.getByRole("button", { name: "Connect Canvas" });
  await expect(connect).toBeEnabled(); // disabled until hydrated
  await connect.click();
  return canvas;
}

async function connectCanvas(page: Page, url: string) {
  const canvas = await openCanvasForm(page);
  await canvas.getByLabel("Calendar Feed link").fill(url);
  await canvas.getByRole("button", { name: "Connect", exact: true }).click();
  return canvas;
}

test("Connections lists Google and Canvas with what Orbit can and can't do", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/connections");
  const google = page.getByRole("region", { name: "Google Calendar" });
  await expect(google.getByText("Not connected.", { exact: false })).toBeVisible();
  await expect(google.getByText("See events on the calendars you pick.")).toBeVisible();
  await expect(google.getByText("Change or delete your events")).toBeVisible();
  const canvas = page.getByRole("region", { name: "Canvas" });
  await expect(canvas.getByRole("heading", { name: "Orbit can't" })).toBeVisible();
  await expect(canvas.getByText("Submit or change your work")).toBeVisible();
});

test("a non-feed Canvas link shows the feed error", async ({ page }) => {
  await signIn(page);
  await connectCanvas(page, "https://example.com/calendar");
  // Filtered: Next's route announcer is an alert too.
  const alert = page.getByRole("alert").filter({ hasText: "Canvas Calendar Feed link" });
  await expect(alert).toHaveText(
    "That isn't a Canvas Calendar Feed link. In Canvas, open Calendar, then Calendar Feed, and copy the link.",
    { timeout: 15_000 }, // a server action round trip, like the sync below
  );
});

test("connecting the Canvas fixture shows its items on Today and Week", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText(NOT_CONNECTED)).toBeVisible();
  const canvas = await connectCanvas(page, FIXTURE_FEED);
  await expect(canvas.getByText(/^Synced/)).toBeVisible({ timeout: 15_000 });

  await page.goto("/");
  await expect(page.getByRole("listitem").filter({ hasText: DUE_TODAY })).toContainText(
    "Due 11:59 PM",
  );
  await expect(page.getByRole("listitem").filter({ hasText: EVENT_TODAY })).toContainText(
    "3:00 PM",
  );
  await expect(page.getByText(DUE_LATER)).toHaveCount(0);

  await page.goto("/week");
  const todayHeading = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date());
  const today = page.getByRole("region", { name: todayHeading });
  await expect(today.getByText(DUE_TODAY)).toBeVisible();
  await expect(today.getByText(EVENT_TODAY)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: DUE_LATER })).toContainText("Due");
});

test("disconnecting Canvas removes its items", async ({ page }) => {
  await signIn(page);
  const canvas = await connectCanvas(page, FIXTURE_FEED);
  await expect(canvas.getByText(/^Synced/)).toBeVisible({ timeout: 15_000 });
  await page.goto("/");
  await expect(page.getByText(DUE_TODAY)).toBeVisible();

  await page.goto("/settings/connections");
  const disconnect = page.getByRole("button", { name: "Disconnect, Canvas" });
  await expect(disconnect).toBeEnabled();
  await disconnect.click();
  await page
    .getByRole("dialog", { name: "Disconnect Canvas?" })
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(
    page.getByRole("region", { name: "Canvas" }).getByText("Not connected.", { exact: false }),
  ).toBeVisible();

  await page.goto("/");
  await expect(page.getByText(NOT_CONNECTED)).toBeVisible();
  await expect(page.getByText(DUE_TODAY)).toHaveCount(0);
});
