import { formatDuration, type TimeFormat } from "@/components/calendar/format";
import type { CalendarItem } from "@/modules/events/domain";
import {
  dateLabel,
  localDateAt,
  whenText,
  type Instant,
  type TimeZoneId,
} from "@/modules/shared/domain";

export { dateLabel, dayLabel, whenText } from "@/modules/shared/domain/time-text";
export { dueText } from "@/modules/tasks/domain/due-text";

/** "45 min", "1h", "1h 30m". */
export function lengthText(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : formatDuration(minutes);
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
