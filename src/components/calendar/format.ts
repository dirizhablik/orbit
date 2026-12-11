import type { LocalDate } from "@/modules/shared/domain";

export {
  clockOfMinute,
  formatClock,
  formatDuration,
  type TimeFormat,
} from "@/modules/shared/domain/time-text";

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
