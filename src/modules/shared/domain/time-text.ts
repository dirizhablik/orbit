import type { Instant, TimeZoneId } from "./time";
import { localDateAt } from "./zoned-time";

/**
 * Day and time words, shared by the UI and Ask Orbit's planners so both say the same thing.
 * `src/components/calendar/format.ts` and `src/components/tasks/format.ts` re-export these.
 */

export type TimeFormat = "12h" | "24h";

const DAY_MS = 86_400_000;

/** "9am", "12:30pm" (12h) or "09:00", "12:30" (24h) for a wall-clock minute of the day. */
export function clockOfMinute(minute: number, timeFormat: TimeFormat): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  if (timeFormat === "24h") return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const suffix = h < 12 ? "am" : "pm";
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${suffix}`;
}

/** An instant as a clock time in `zone`: "9am", "12:30pm" or "09:00". */
export function formatClock(at: string, zone: string, timeFormat: TimeFormat): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(Date.parse(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return clockOfMinute(get("hour") * 60 + get("minute"), timeFormat);
}

/** "45m", "2h", "1h 10m". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** A local date as "Today", "Tomorrow", "Thu" within 6 days, else "Thu Dec 17". */
export function dateLabel(date: string, today: string): string {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  const within = Math.abs(days) <= 6;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", // a LocalDate parses as UTC midnight
    weekday: "short",
    ...(within ? {} : { month: "short", day: "numeric" }),
  })
    .format(Date.parse(date))
    .replace(",", "");
}

/** The local day of `at` in `zone`, relative to `now`'s. */
export function dayLabel(at: Instant, now: Instant, zone: TimeZoneId): string {
  return dateLabel(localDateAt(Date.parse(at), zone), localDateAt(Date.parse(now), zone));
}

/** "Thu 9am", "Thu 9:30am" or "Thu 09:00": the day label and the app's clock. */
export function whenText(at: Instant, now: Instant, zone: TimeZoneId, timeFormat: TimeFormat) {
  return `${dayLabel(at, now, zone)} ${formatClock(at, zone, timeFormat)}`;
}
