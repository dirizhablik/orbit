import { localDateAt, type Instant, type TimeZoneId } from "@/modules/shared/domain";

const DAY_MS = 86_400_000;

/** The chat's divider for `at`'s day in `zone`: "Today", "Yesterday", "Mon Jan 4", "Thu Dec 31, 2026". */
export function dayDivider(at: Instant, now: Instant, zone: TimeZoneId): string {
  const day = localDateAt(Date.parse(at), zone);
  const today = localDateAt(Date.parse(now), zone);
  const back = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  const text = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", // a LocalDate parses as UTC midnight
    weekday: "short",
    month: "short",
    day: "numeric",
  })
    .format(Date.parse(day))
    .replace(",", "");
  const year = day.slice(0, 4);
  return year === today.slice(0, 4) ? text : `${text}, ${year}`;
}
