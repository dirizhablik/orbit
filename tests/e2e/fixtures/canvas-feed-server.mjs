// E2E only: serves tests/fixtures/canvas/feed.ics with its dates moved next to today (UTC), so
// the app's Canvas client (pointed here by CANVAS_FIXTURE_ORIGIN under APP_ENV=test) sees a
// live-looking feed. The E2E browser runs in UTC, so its profile zone agrees with these dates.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const PORT = 4010;
const FEED_PATH = "/feeds/calendars/user_e2e.ics";
const CHANGED_PATH = "/feeds/calendars/user_e2e_changed.ics";
const template = readFileSync(new URL("../../fixtures/canvas/feed.ics", import.meta.url), "utf8");

const ymd = (date) => date.toISOString().slice(0, 10).replaceAll("-", "");
const addDays = (date, days) => new Date(date.getTime() + days * 86_400_000);

/** The feed as of `now`: an assignment due today 23:59, a course event today, a due date later in the week. */
export function feedFor(now) {
  const today = ymd(now);
  // "Later this week" for a Monday week: tomorrow, unless today is Sunday (then Saturday).
  const later = now.getUTCDay() === 0 ? addDays(now, -1) : addDays(now, 1);
  return template
    .replaceAll("20261107T055900Z", `${today}T235900Z`)
    .replace("DTSTART;VALUE=DATE:20261110", `DTSTART;VALUE=DATE:${ymd(later)}`)
    .replace("DTEND;VALUE=DATE:20261111", `DTEND;VALUE=DATE:${ymd(addDays(later, 1))}`)
    .replace("DTSTART:20261104T150000Z", `DTSTART:${today}T150000Z`)
    .replace("DTEND:20261104T161500Z", `DTEND:${today}T161500Z`)
    .replaceAll(/\r?\n/g, "\r\n"); // RFC 5545 line endings
}

/** The same feed after Canvas edited the course event: new title and time, same UID. */
export function changedFeedFor(now) {
  return feedFor(now)
    .replace("Midterm review session [CHEM-110-01]", "Moved review session [CHEM-110-01]")
    .replace(`${ymd(now)}T150000Z`, `${ymd(now)}T170000Z`);
}

createServer((req, res) => {
  const feed =
    req.url === FEED_PATH ? feedFor : req.url === CHANGED_PATH ? changedFeedFor : undefined;
  if (req.method !== "GET" || !feed) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": "text/calendar; charset=utf-8" }).end(feed(new Date()));
}).listen(PORT, "127.0.0.1");
