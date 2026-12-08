import type { LocalDate } from "@/modules/shared/domain";

export type TimeFormat = "12h" | "24h";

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

/** "Thursday, Dec 3". A LocalDate parses as UTC midnight, so format it in UTC. */
export function formatDayTitle(date: LocalDate | string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(Date.parse(date));
}

/** "Feb 1", with the year when it isn't `currentYear`. */
export function formatShortDate(date: LocalDate | string, currentYear: number): string {
  const withYear = Number(date.slice(0, 4)) !== currentYear;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(Date.parse(date));
}
