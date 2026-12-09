import { z } from "zod";
import {
  InstantSchema,
  LocalDateSchema,
  TimeZoneIdSchema,
  localDateAt,
  rangesOverlap,
  canonicalInstant,
  utcMs,
  zoneOffsetMs,
  type Instant,
  type InstantRange,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { eventInstantRange, type EventTiming } from "./event";

/**
 * The repeat rules Google Calendar's "Custom" dialog can produce, as a typed value.
 * Anything else in an RRULE is "unsupported" and must be shown, not guessed at.
 */

export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type RuleEnd =
  | { kind: "never" }
  | { kind: "until"; until: Instant | LocalDate } // inclusive
  | { kind: "count"; count: number };

export type RepeatRule =
  | { freq: "daily"; interval: number; end: RuleEnd }
  | { freq: "weekly"; interval: number; days: Weekday[]; weekStart: Weekday; end: RuleEnd }
  | {
      freq: "monthly";
      interval: number;
      on: { kind: "day" } | { kind: "weekday"; nth: 1 | 2 | 3 | 4 | -1; day: Weekday };
      end: RuleEnd;
    }
  | { freq: "yearly"; interval: number; end: RuleEnd };

const WeekdaySchema = z.enum(WEEKDAYS);
const MAX_INTERVAL = 999;
const MAX_COUNT = 5000;
const IntervalSchema = z.number().int().min(1).max(MAX_INTERVAL);
const RuleEndSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("never") }),
  z.object({ kind: z.literal("until"), until: z.union([InstantSchema, LocalDateSchema]) }),
  z.object({ kind: z.literal("count"), count: z.number().int().min(1).max(MAX_COUNT) }),
]);

export const RepeatRuleSchema: z.ZodType<RepeatRule> = z.discriminatedUnion("freq", [
  z.object({ freq: z.literal("daily"), interval: IntervalSchema, end: RuleEndSchema }),
  z.object({
    freq: z.literal("weekly"),
    interval: IntervalSchema,
    days: z.array(WeekdaySchema).min(1),
    weekStart: WeekdaySchema,
    end: RuleEndSchema,
  }),
  z.object({
    freq: z.literal("monthly"),
    interval: IntervalSchema,
    on: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("day") }),
      z.object({
        kind: z.literal("weekday"),
        nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]),
        day: WeekdaySchema,
      }),
    ]),
    end: RuleEndSchema,
  }),
  z.object({ freq: z.literal("yearly"), interval: IntervalSchema, end: RuleEndSchema }),
]);

const FREQUENCIES = {
  DAILY: "daily",
  WEEKLY: "weekly",
  MONTHLY: "monthly",
  YEARLY: "yearly",
} as const;
const ALLOWED_PARTS = new Set([
  "FREQ",
  "INTERVAL",
  "BYDAY",
  "BYMONTHDAY",
  "COUNT",
  "UNTIL",
  "WKST",
]);

export function parseRule(line: string, start: EventTiming): RepeatRule | "unsupported" {
  const [name, body] = splitOnce(line, ":");
  if (name !== "RRULE" || body === undefined) return "unsupported";

  const parts = new Map<string, string>();
  for (const part of body.split(";")) {
    const [key, value] = splitOnce(part, "=");
    if (!key || !value || !ALLOWED_PARTS.has(key) || parts.has(key)) return "unsupported";
    parts.set(key, value);
  }

  const freq = FREQUENCIES[parts.get("FREQ") as keyof typeof FREQUENCIES];
  if (!freq) return "unsupported";

  const interval = parts.has("INTERVAL")
    ? parsePositiveInt(parts.get("INTERVAL")!, MAX_INTERVAL)
    : 1;
  const end = parseEnd(parts.get("COUNT"), parts.get("UNTIL"), start);
  if (interval === null || end === null) return "unsupported";

  const byDay = parts.get("BYDAY")?.split(",");
  const byMonthDay = parts.get("BYMONTHDAY");
  if (byMonthDay !== undefined && freq !== "monthly") return "unsupported";
  switch (freq) {
    case "daily":
    case "yearly":
      return byDay ? "unsupported" : { freq, interval, end };
    case "weekly": {
      const days = [...new Set(byDay ?? [weekdayOfStart(start)])];
      const weekStart = parts.get("WKST") ?? "MO";
      return days.every(isWeekday) && isWeekday(weekStart)
        ? { freq, interval, days: days as Weekday[], weekStart, end }
        : "unsupported";
    }
    case "monthly": {
      if (byMonthDay !== undefined) {
        // Google's "monthly on day N" is only the same-day-as-start case.
        const sameDay =
          !byDay && Number(byMonthDay) === dayOfMonthOfStart(start) && /^\d+$/.test(byMonthDay);
        return sameDay ? { freq, interval, on: { kind: "day" }, end } : "unsupported";
      }
      if (!byDay) return { freq, interval, on: { kind: "day" }, end };
      const match = byDay.length === 1 ? /^(-1|[1-4])([A-Z]{2})$/.exec(byDay[0]!) : null;
      const day = match?.[2];
      if (!match || !day || !isWeekday(day)) return "unsupported";
      const nth = Number(match[1]) as 1 | 2 | 3 | 4 | -1;
      return { freq, interval, on: { kind: "weekday", nth, day }, end };
    }
  }
}

export function formatRule(rule: RepeatRule): string {
  const parts = [`FREQ=${rule.freq.toUpperCase()}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === "weekly") {
    parts.push(`BYDAY=${rule.days.join(",")}`);
    if (rule.weekStart !== "MO") parts.push(`WKST=${rule.weekStart}`);
  }
  if (rule.freq === "monthly" && rule.on.kind === "weekday") {
    parts.push(`BYDAY=${rule.on.nth}${rule.on.day}`);
  }
  if (rule.end.kind === "count") parts.push(`COUNT=${rule.end.count}`);
  if (rule.end.kind === "until") parts.push(`UNTIL=${compact(rule.end.until)}`);
  return `RRULE:${parts.join(";")}`;
}

/** An EXDATE or RDATE line as instants (timed values) and local dates (all-day values); null if malformed. */
export function parseDateList(
  line: string,
  seriesZone: TimeZoneId,
): (Instant | LocalDate)[] | null {
  const [head, values] = splitOnce(line, ":");
  const [name, ...params] = (head ?? "").split(";");
  if ((name !== "EXDATE" && name !== "RDATE") || !values) return null;

  let zoneId: TimeZoneId = seriesZone;
  for (const param of params) {
    const [key, value] = splitOnce(param, "=");
    if (key === "TZID") {
      const parsed = TimeZoneIdSchema.safeParse(value);
      if (!parsed.success) return null;
      zoneId = parsed.data;
    } else if (!(key === "VALUE" && (value === "DATE" || value === "DATE-TIME"))) {
      return null;
    }
  }

  const result: (Instant | LocalDate)[] = [];
  for (const value of values.split(",")) {
    const parsed = parseValue(value, zoneId);
    if (parsed === null) return null;
    result.push(parsed);
  }
  return result;
}

function parseEnd(count: string | undefined, until: string | undefined, start: EventTiming) {
  if (count !== undefined && until !== undefined) return null;
  if (count !== undefined) {
    const n = parsePositiveInt(count, MAX_COUNT);
    return n === null ? null : ({ kind: "count", count: n } as const);
  }
  if (until === undefined) return { kind: "never" } as const;

  const zoneId = start.kind === "timed" ? start.timeZone : null;
  const parsed = parseValue(until, zoneId, true);
  // An all-day series ends on a date; a timed series on an instant.
  if (parsed === null || (zoneId === null) !== LocalDateSchema.safeParse(parsed).success)
    return null;
  return { kind: "until", until: parsed } as const;
}

/**
 * `YYYYMMDD` (a date), `YYYYMMDDTHHMMSSZ` (an instant) or `YYYYMMDDTHHMMSS` (wall time in `zone`).
 * With `endOfDay`, a date in a timed series becomes 23:59:59 local, so UNTIL stays inclusive.
 */
function parseValue(value: string, zone: TimeZoneId | null, endOfDay = false) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, utc] = m;
  const date = LocalDateSchema.safeParse(`${y}-${mo}-${d}`);
  if (!date.success) return null;
  if (h === undefined) {
    return endOfDay && zone ? withSeconds(date.data, 23 * 60 + 59, 59, zone) : date.data;
  }
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  if (utc) return InstantSchema.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  return zone ? withSeconds(date.data, Number(h) * 60 + Number(mi), Number(s), zone) : null;
}

function withSeconds(date: LocalDate, minutes: number, seconds: number, zone: TimeZoneId) {
  const base = Date.parse(wallTimeToInstant(date, minutes, zone));
  return canonicalInstant(base + seconds * 1000);
}

/**
 * The instant of a local wall time. A time skipped by spring-forward moves forward by the gap
 * (2:30 becomes 3:30); on fall-back the first of the two times is used.
 */
export function wallTimeToInstant(
  date: LocalDate,
  minutesOfDay: number,
  zone: TimeZoneId,
): Instant {
  const [y = 0, mo = 0, d = 0] = date.split("-").map(Number);
  const wall = utcMs(y, mo, d, 0, 0, 0) + minutesOfDay * 60_000;
  const offsets = [-86_400_000, 86_400_000].map((shift) => zoneOffsetMs(wall + shift, zone));
  const valid = [...new Set(offsets)]
    .map((offset) => wall - offset)
    .filter((candidate) => wall - candidate === zoneOffsetMs(candidate, zone));
  // No valid candidate means a gap: apply the offset from before the jump.
  const epoch = valid.length > 0 ? Math.min(...valid) : wall - offsets[0]!;
  return canonicalInstant(epoch);
}

function compact(value: Instant | LocalDate): string {
  return value.replace(/[-:]/g, "").replace(/\.\d+/, "");
}

function startDate(start: EventTiming): string {
  return start.kind === "timed"
    ? localDateAt(Date.parse(start.start), start.timeZone)
    : start.startDate;
}

function dayOfMonthOfStart(start: EventTiming): number {
  return Number(startDate(start).slice(8));
}

function weekdayOfStart(start: EventTiming): Weekday {
  // getUTCDay: 0 = Sunday.
  return WEEKDAYS[(new Date(`${startDate(start)}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}

const isWeekday = (value: string): value is Weekday =>
  (WEEKDAYS as readonly string[]).includes(value);

function parsePositiveInt(value: string, max: number): number | null {
  const n = /^\d+$/.test(value) ? Number(value) : 0;
  return n >= 1 && n <= max ? n : null;
}

function splitOnce(text: string, separator: string): [string, string | undefined] {
  const i = text.indexOf(separator);
  return i < 0 ? [text, undefined] : [text.slice(0, i), text.slice(i + 1)];
}

export interface Occurrence {
  /** The occurrence's start as the rule generated it: an Instant (timed) or LocalDate (all-day). */
  originalStart: Instant | LocalDate;
  timing: EventTiming; // same duration as the series' first occurrence
}

/**
 * Safety cap on how many rule periods (days, weeks, months or years) are stepped through from the
 * series start. A series needing more (a daily one started over 50 years before the range) just
 * stops producing; it also guarantees termination for rules that skip most periods.
 */
const MAX_PERIODS = 20_000;
const DAY_MS = 86_400_000;

/** Occurrences overlapping `range`, in start order, generated in the series' zone. */
export function occurrences(
  series: { timing: EventTiming; rule: RepeatRule },
  range: InstantRange,
  viewerZone: TimeZoneId,
): Occurrence[] {
  const { timing, rule } = series;
  const first = startDate(timing) as LocalDate;
  const rangeStart = Date.parse(range.start);
  const rangeEnd = Date.parse(range.end);

  let minutes = 0;
  let lengthMs: number;
  let subMinuteMs = 0; // seconds and ms of the start, kept on every occurrence
  if (timing.kind === "timed") {
    const startMs = Date.parse(timing.start);
    minutes = wallMinutes(startMs, timing.timeZone);
    subMinuteMs = ((startMs % 60_000) + 60_000) % 60_000;
    lengthMs = Date.parse(timing.end) - startMs;
  } else {
    lengthMs = Date.parse(timing.endDate) - Date.parse(timing.startDate);
  }

  const result: Occurrence[] = [];
  let generated = 0;
  for (const date of fromStart(rule, first)) {
    if (rule.end.kind === "count" && generated >= rule.end.count) break;
    generated++;

    // Cheap day-level bounds first, so the zone math only runs near the range.
    const dayMs = Date.parse(date);
    if (dayMs - 2 * DAY_MS >= rangeEnd) break;
    if (dayMs + lengthMs + 2 * DAY_MS <= rangeStart) continue;

    let occurrence: Occurrence;
    if (timing.kind === "timed") {
      // The first occurrence is the stored start itself (it may be the second 1:30 on fall-back).
      const start =
        generated === 1
          ? timing.start
          : canonicalInstant(
              Date.parse(wallTimeToInstant(date, minutes, timing.timeZone)) + subMinuteMs,
            );
      const end = canonicalInstant(Date.parse(start) + lengthMs);
      occurrence = { originalStart: start, timing: { ...timing, start, end } };
    } else {
      const endDate = dateAt(dayMs + lengthMs);
      occurrence = { originalStart: date, timing: { ...timing, startDate: date, endDate } };
    }

    // DTSTART shows even when UNTIL falls before it (fromStart), so a series never vanishes.
    if (generated > 1 && rule.end.kind === "until" && occurrence.originalStart > rule.end.until) {
      break;
    }
    if (rangesOverlap(eventInstantRange(occurrence.timing, viewerZone), range)) {
      result.push(occurrence);
    }
  }
  return result;
}

/** Minutes past local midnight of the instant `ms` in `zone`. */
function wallMinutes(ms: number, zone: TimeZoneId): number {
  const wall = ms + zoneOffsetMs(ms, zone);
  return Math.floor((((wall % DAY_MS) + DAY_MS) % DAY_MS) / 60_000);
}

/**
 * `timing` moved to the first date `rule` produces on or after its start, at the same wall time in
 * its zone (timed) and with the same length, so the expander never shows a start off the rule.
 */
export function startOnRule(timing: EventTiming, rule: RepeatRule): EventTiming {
  const from = startDate(timing) as LocalDate;
  const to = firstRuleDate(rule, from, from);
  if (!to || to === from) return timing;
  if (timing.kind === "all_day") {
    const days = Date.parse(timing.endDate) - Date.parse(from);
    return { kind: "all_day", startDate: to, endDate: dateAt(Date.parse(to) + days) };
  }
  const at = Date.parse(timing.start);
  const subMinute = ((at % 60_000) + 60_000) % 60_000;
  const wall = wallTimeToInstant(to, wallMinutes(at, timing.timeZone), timing.timeZone);
  const start = canonicalInstant(Date.parse(wall) + subMinute);
  const end = canonicalInstant(Date.parse(start) + Date.parse(timing.end) - at);
  return { ...timing, start, end };
}

const dateAt = (ms: number) => LocalDateSchema.parse(new Date(ms).toISOString().slice(0, 10));

/** DTSTART is always the first occurrence (RFC 5545), even when the rule would not generate it. */
function* fromStart(rule: RepeatRule, first: LocalDate): Generator<LocalDate> {
  yield first;
  for (const date of candidateDates(rule, first)) if (date > first) yield date;
}

/**
 * First date >= `from` that `rule` generates for a series anchored at `anchor`. Unlike `occurrences`
 * it does not treat the anchor as an occurrence, and it ignores `rule.end`.
 */
export function firstRuleDate(
  rule: RepeatRule,
  anchor: LocalDate,
  from: LocalDate,
): LocalDate | null {
  for (const date of candidateDates(rule, anchor)) if (date >= from) return date;
  return null;
}

/** How many occurrences the series generates on dates before `cut` (the start included). */
export function countBefore(
  series: { timing: EventTiming; rule: RepeatRule },
  cut: LocalDate,
): number {
  const { rule } = series;
  const limit = rule.end.kind === "count" ? rule.end.count : Infinity;
  let n = 0;
  for (const date of fromStart(rule, startDate(series.timing) as LocalDate)) {
    if (date >= cut || n >= limit) break;
    n++;
  }
  return n;
}

/** Local dates the rule generates, ascending, from `first` (the series' first local date). */
function* candidateDates(rule: RepeatRule, first: LocalDate): Generator<LocalDate> {
  const base = Date.parse(first);
  const [year = 0, month = 1, day = 1] = first.split("-").map(Number);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10) as LocalDate;
  // A real calendar date, or null (Feb 30, Apr 31, ...). Years 0-99 are not remapped.
  const calendarDay = (y: number, m: number, d: number): LocalDate | null => {
    if (y > 9999) return null;
    const date = new Date(0);
    date.setUTCFullYear(y, m - 1, d);
    return date.getUTCMonth() === m - 1 ? iso(date.getTime()) : null;
  };

  for (let k = 0; k < MAX_PERIODS; k++) {
    const step = k * rule.interval;
    switch (rule.freq) {
      case "daily":
        yield iso(base + step * DAY_MS);
        break;
      case "weekly": {
        const wkst = WEEKDAYS.indexOf(rule.weekStart);
        const sinceWeekStart = (index: number) => (index - wkst + 7) % 7;
        const weekStart = base - sinceWeekStart((new Date(base).getUTCDay() + 6) % 7) * DAY_MS;
        const offsets = rule.days
          .map((d) => sinceWeekStart(WEEKDAYS.indexOf(d)))
          .sort((a, b) => a - b);
        for (const offset of offsets) {
          const ms = weekStart + (step * 7 + offset) * DAY_MS;
          if (ms >= base) yield iso(ms);
        }
        break;
      }
      case "monthly": {
        const total = month - 1 + step;
        const y = year + Math.floor(total / 12);
        const m = (total % 12) + 1;
        const date =
          rule.on.kind === "day" ? calendarDay(y, m, day) : nthWeekday(y, m, rule.on, calendarDay);
        if (date && Date.parse(date) >= base) yield date;
        if (y > 9999) return;
        break;
      }
      case "yearly": {
        if (year + step > 9999) return;
        const date = calendarDay(year + step, month, day);
        if (date) yield date;
        break;
      }
    }
  }
}

function nthWeekday(
  y: number,
  m: number,
  on: { nth: 1 | 2 | 3 | 4 | -1; day: Weekday },
  calendarDay: (y: number, m: number, d: number) => LocalDate | null,
): LocalDate | null {
  const target = (WEEKDAYS.indexOf(on.day) + 1) % 7; // getUTCDay: 0 = Sunday
  const firstOfMonth = new Date(0);
  firstOfMonth.setUTCFullYear(y, m - 1, 1);
  const firstDow = firstOfMonth.getUTCDay();
  if (on.nth > 0) return calendarDay(y, m, 1 + ((target - firstDow + 7) % 7) + (on.nth - 1) * 7);
  const last = new Date(0);
  last.setUTCFullYear(y, m, 0);
  return calendarDay(y, m, last.getUTCDate() - ((last.getUTCDay() - target + 7) % 7));
}

export const DAY_NAMES: Record<Weekday, string> = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
  SU: "Sunday",
};
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const ORDINALS = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" } as const;

/** The rule as a sentence ("Weekly on Monday and Wednesday, 10 times"). Built by hand: no machine-zone Intl. */
export function describeRule(rule: RepeatRule, start: EventTiming, zone: TimeZoneId): string {
  const date =
    start.kind === "timed" ? localDateAt(Date.parse(start.start), zone) : start.startDate;
  const [, month = 1, day = 1] = date.split("-").map(Number);
  const every = (unit: string, singular: string) =>
    rule.interval > 1 ? `Every ${rule.interval} ${unit}` : singular;
  const names = rule.freq === "weekly" ? rule.days.map((d) => DAY_NAMES[d]) : [];
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join("");

  let text: string;
  switch (rule.freq) {
    case "daily":
      text = every("days", "Daily");
      break;
    case "weekly":
      text = `${every("weeks", "Weekly")} on ${list}`;
      break;
    case "monthly": {
      const on =
        rule.on.kind === "day"
          ? `day ${day}`
          : `the ${ORDINALS[rule.on.nth]} ${DAY_NAMES[rule.on.day]}`;
      text = `${every("months", "Monthly")} on ${on}`;
      break;
    }
    case "yearly":
      text = `${every("years", "Yearly")} on ${MONTH_NAMES[month - 1]} ${day}`;
      break;
  }

  if (rule.end.kind === "count")
    return `${text}, ${rule.end.count === 1 ? "once" : `${rule.end.count} times`}`;
  if (rule.end.kind === "until") {
    const u = LocalDateSchema.safeParse(rule.end.until).success
      ? rule.end.until
      : localDateAt(Date.parse(rule.end.until), zone);
    const [y, m = 1, d = 1] = u.split("-").map(Number);
    return `${text}, until ${MONTH_NAMES[m - 1]!.slice(0, 3)} ${d}, ${y}`;
  }
  return text;
}
