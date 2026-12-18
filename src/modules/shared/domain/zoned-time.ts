import {
  InstantSchema,
  LocalDateSchema,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "./time";

/**
 * The UTC instant at which `date` begins (local midnight) in `zone`.
 * Correct across DST transitions, including zones whose transition happens
 * at midnight (where local midnight may not exist and the day starts at 01:00).
 * If the zone skipped the entire date (e.g. Pacific/Apia, 2011-12-30), the
 * result is the start of the next existing local day.
 */
export function localMidnightInstant(date: LocalDate | string, zone: TimeZoneId | string): Instant {
  const parsed = LocalDateSchema.safeParse(date);
  if (!parsed.success) throw new RangeError("Expected a valid YYYY-MM-DD local date");
  const [year = NaN, month = NaN, day = NaN] = parsed.data.split("-").map(Number);
  const wallClockAsUtc = utcMs(year, month, day, 0, 0, 0);

  // Iterate offset lookups: the first guess uses the offset at the wall-clock
  // time read as UTC, the second corrects for an offset change in between.
  let candidate = wallClockAsUtc - zoneOffsetMs(wallClockAsUtc, zone);
  candidate = wallClockAsUtc - zoneOffsetMs(candidate, zone);

  // If midnight was skipped by a DST jump, `candidate` lands before the day
  // starts locally; advance to the first instant that is on `date`.
  if (localDateAt(candidate, zone) < date) {
    candidate += zoneOffsetMs(candidate + 86_400_000, zone) - zoneOffsetMs(candidate, zone);
  }
  return InstantSchema.parse(new Date(candidate).toISOString());
}

/** The zone's UTC offset in milliseconds at `epochMs` (positive east of UTC). */
export function zoneOffsetMs(epochMs: number, zone: string): number {
  const fields = wallClockFields(epochMs, zone);
  const wallClockAsUtc = utcMs(
    fields.year,
    fields.month,
    fields.day,
    fields.hour,
    fields.minute,
    fields.second,
  );
  return wallClockAsUtc - Math.floor(epochMs / 1000) * 1000;
}

/** The local calendar date (`YYYY-MM-DD`) at `epochMs` in `zone`. */
export function localDateAt(epochMs: number, zone: string): string {
  const { year, month, day } = wallClockFields(epochMs, zone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Like `Date.UTC` (1-based month), but years 0–99 are taken literally, not as 19xx. */
export function utcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

// Building an Intl formatter costs far more than using one, and planning a day reads zones thousands of times.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

function wallClockFields(epochMs: number, zone: string) {
  const parts = formatterFor(zone).formatToParts(new Date(epochMs));
  const field = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value;
    if (value === undefined) throw new RangeError(`Missing ${type} for zone ${zone}`);
    return Number(value);
  };
  return {
    year: field("year"),
    month: field("month"),
    day: field("day"),
    hour: field("hour"),
    minute: field("minute"),
    second: field("second"),
  };
}
