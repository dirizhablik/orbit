import { formatClock, formatDuration, type TimeFormat } from "@/components/calendar/format";
import type { CalendarItem } from "@/modules/events/domain";
import { localDateAt, type Instant, type TimeZoneId } from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

const DAY_MS = 86_400_000;

/** "45 min", "1h", "1h 30m". */
export function lengthText(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : formatDuration(minutes);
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

/** "Due Fri", or "Overdue" once the due day (or instant) has passed; null without a due. */
export function dueText(task: Pick<Task, "due">, now: Instant, zone: TimeZoneId): string | null {
  const { due } = task;
  if (due === null) return null;
  const today = localDateAt(Date.parse(now), due.kind === "date" ? due.timeZone : zone);
  const overdue = due.kind === "date" ? due.date < today : Date.parse(due.at) <= Date.parse(now);
  if (overdue) return "Overdue";
  const date = due.kind === "date" ? due.date : localDateAt(Date.parse(due.at), zone);
  return `Due ${dateLabel(date, localDateAt(Date.parse(now), zone))}`;
}

/** When a calendar item happens: "Thu 9am" when timed, else the day ("Today", "Sun"). */
export function itemWhen(
  { timing: t }: CalendarItem,
  now: Instant,
  zone: TimeZoneId,
  timeFormat: TimeFormat,
): string {
  if (t.kind === "timed") return whenText(t.start, now, zone, timeFormat);
  if (t.kind === "due" && t.at !== null) return whenText(t.at, now, zone, timeFormat);
  return dateLabel(t.kind === "all_day" ? t.startDate : t.date, localDateAt(Date.parse(now), zone));
}
