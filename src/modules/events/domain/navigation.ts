import { LocalDateSchema, type LocalDate } from "@/modules/shared/domain";

const DAY_MS = 86_400_000;

export function addDays(date: LocalDate, days: number): LocalDate {
  return LocalDateSchema.parse(
    new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10),
  );
}

const MIN_YEAR = 1900;
const MAX_YEAR = 2199; // a typed 9999-12-31 would overflow into year 10000 when the page adds days

/** A real calendar date in a sane year range, or null ("2026-02-30" is not one). */
function validDate(value: string | undefined): LocalDate | null {
  const parsed = LocalDateSchema.safeParse(value);
  if (!parsed.success) return null;
  const year = Number(parsed.data.slice(0, 4));
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  const roundTrip = new Date(Date.parse(parsed.data)).toISOString().slice(0, 10);
  return roundTrip === parsed.data ? parsed.data : null;
}

/** A valid ?date= or `today`. */
export function parseDayParam(value: string | undefined, today: LocalDate): LocalDate {
  return validDate(value) ?? today;
}

/** The first day of the week containing `date`. */
export function weekStartOf(date: LocalDate, weekStartsOn: "monday" | "sunday"): LocalDate {
  const weekday = new Date(Date.parse(date)).getUTCDay(); // 0 = Sunday
  return addDays(date, -(weekStartsOn === "monday" ? (weekday + 6) % 7 : weekday));
}

/** A valid ?start= snapped to its week's first day, or this week's first day. */
export function parseWeekParam(
  value: string | undefined,
  today: LocalDate,
  weekStartsOn: "monday" | "sunday",
): LocalDate {
  return weekStartOf(validDate(value) ?? today, weekStartsOn);
}

/** A valid ?month=YYYY-MM as its first day, or today's month's first day. */
export function parseMonthParam(value: string | undefined, today: LocalDate): LocalDate {
  const first = /^\d{4}-\d{2}$/.test(value ?? "") ? validDate(`${value}-01`) : null;
  return first ?? LocalDateSchema.parse(`${today.slice(0, 7)}-01`);
}

/** Whole weeks covering the month, as [from, to) local dates. */
export function monthGridRange(
  monthFirst: LocalDate,
  weekStartsOn: "monday" | "sunday",
): { from: LocalDate; to: LocalDate } {
  const [y = NaN, m = NaN] = monthFirst.split("-").map(Number);
  const nextMonth = LocalDateSchema.parse(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10));
  const from = weekStartOf(monthFirst, weekStartsOn);
  const lastWeek = weekStartOf(addDays(nextMonth, -1), weekStartsOn);
  return { from, to: addDays(lastWeek, 7) };
}
