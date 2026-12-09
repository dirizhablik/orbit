import {
  LocalDateSchema,
  TimeZoneIdSchema,
  canonicalInstant,
  localDateAt,
  utcMs,
  zoneOffsetMs,
  type EventId,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { EventTiming } from "./event";
import { addDays } from "./navigation";
import {
  WEEKDAYS,
  firstRuleDate,
  formatRule,
  occurrences,
  wallTimeToInstant,
  type Occurrence,
  type RepeatRule,
  type Weekday,
} from "./recurrence";
import type { NewEvent, StoredEvent } from "./stored-event";

/**
 * Edits of a repeating event beyond one date ("This and following", "All events"), planned as row
 * writes that `apply_series_edit` applies in one transaction. See the 3d spec §5.2.
 */

export type Scope = "this" | "following" | "all";
/** Stored columns a series write may set. */
export type SeriesFields = Partial<
  Pick<
    StoredEvent,
    | "title"
    | "timing"
    | "lifeAreaId"
    | "areaSetByUser"
    | "location"
    | "meetingLink"
    | "notes"
    | "busy"
    | "cancelled"
    | "rule"
    | "recurringEventId"
    | "originalStart"
  >
>;
export type SeriesWrite =
  | { op: "insert"; row: NewEvent & { createdAt?: Instant }; importIds?: string[] }
  | { op: "update"; id: EventId; fields: SeriesFields }
  | { op: "delete"; id: EventId };
export interface SeriesEdit {
  series: StoredEvent; // rule !== null
  exceptions: readonly StoredEvent[]; // every row with recurringEventId === series.id
  chosen: Occurrence; // as the series generates it (originalStart + timing)
  change: { kind: "update"; fields: SeriesFields } | { kind: "delete" };
  scope: "following" | "all";
  newId: () => EventId;
}

const DAY_MS = 86_400_000;
const UTC = TimeZoneIdSchema.parse("UTC");

/** The writes, in order: inserts, then updates, then deletes (exceptions before their series). */
export function planSeriesEdit(edit: SeriesEdit): SeriesWrite[] {
  const { series, exceptions, chosen, change } = edit;
  if (!series.rule) throw new Error("planSeriesEdit needs a series");
  if (edit.scope === "following") throw new Error("This and following is not planned yet");
  if (change.kind === "delete") {
    return [...exceptions, series].map(({ id }): SeriesWrite => ({ op: "delete", id }));
  }

  // Keys that say which row is which never spread from a change to every row.
  const {
    timing,
    rule,
    cancelled: _cancelled,
    recurringEventId: _series,
    originalStart: _key,
    ...shared
  } = change.fields;
  if (rule === null) throw new Error("Stopping a series is not a scope edit");
  if (!timing && !rule) return [series, ...exceptions].flatMap((r) => update(r.id, shared));

  const next = reshape(series.timing, series.rule, chosen, timing ?? chosen.timing, rule);
  const seriesFields: SeriesFields = { ...shared };
  if (!sameTiming(next.timing, series.timing)) seriesFields.timing = next.timing;
  if (formatRule(next.rule) !== formatRule(series.rule)) seriesFields.rule = next.rule;

  const updates = update(series.id, seriesFields);
  const deletes: SeriesWrite[] = [];
  const oldZone = zoneOf(series.timing);
  for (const e of exceptions) {
    const key = e.originalStart!;
    const date = next.moveDate(dateOf(key, oldZone));
    const now = date && occurrenceOn(next, date);
    if (!now) {
      deletes.push({ op: "delete", id: e.id });
      continue;
    }
    // The chosen exception takes the new time; others only if they still sat on their occurrence.
    const unmoved =
      (timing !== undefined && Date.parse(key) === Date.parse(chosen.originalStart)) ||
      (e.timing.kind === series.timing.kind &&
        startMs(e.timing) === Date.parse(key) &&
        lengthMs(e.timing) === lengthMs(series.timing));
    const fields: SeriesFields = { ...shared };
    if (Date.parse(now.originalStart) !== Date.parse(key)) fields.originalStart = now.originalStart;
    if (unmoved && !sameTiming(e.timing, now.timing)) fields.timing = now.timing;
    updates.push(...update(e.id, fields));
  }
  return [...updates, ...deletes];
}

interface Reshaped {
  timing: EventTiming;
  rule: RepeatRule;
  /** Where an exception's original date now falls; null drops the exception. */
  moveDate: (date: LocalDate) => LocalDate | null;
}

/** The series after the chosen occurrence moves to `target` (or the rule becomes `given`). */
function reshape(
  current: EventTiming,
  old: RepeatRule,
  chosen: Occurrence,
  target: EventTiming,
  given: RepeatRule | undefined,
): Reshaped {
  const oldZone = zoneOf(current);
  // Rule math in the series' zone; an all-day series becoming timed takes the new zone.
  const zone = target.kind === "timed" ? (oldZone ?? target.timeZone) : null;
  const from = dateOf(chosen.originalStart, oldZone);
  const to = dateOf(target.kind === "timed" ? target.start : target.startDate, zone);
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  const start = dateOf(current.kind === "timed" ? current.start : current.startDate, oldZone);

  let rule = given ?? movedRule(old, from, to);
  const newPattern = !samePattern(rule, old);
  const anchoredByDay = old.freq === "yearly" || (old.freq === "monthly" && old.on.kind === "day");

  let first = start;
  if (!given && old.freq === "daily") first = addDays(start, days);
  if (!given && anchoredByDay && days !== 0) first = reanchor(old.freq, start, from, to);
  // The expander always shows the start, so it must be a date the rule produces.
  if (newPattern) first = firstRuleDate(rule, first, first) ?? first;

  if (rule.end.kind === "until") {
    const last = dateOf(rule.end.until, oldZone);
    rule = { ...rule, end: { kind: "until", until: zone ? endOfDay(last, zone) : last } };
  }

  let moveDate: Reshaped["moveDate"] = (date) => date;
  const shapeChanged =
    target.kind !== current.kind ||
    (given && newPattern) ||
    ((old.freq === "monthly" || old.freq === "yearly") && days !== 0);
  if (shapeChanged) moveDate = () => null;
  else if (old.freq === "daily") moveDate = (date) => addDays(date, days);
  else if (old.freq === "weekly" && weekdayOf(from) !== weekdayOf(to)) {
    const merged = old.days.includes(weekdayOf(to));
    moveDate = (date) =>
      weekdayOf(date) !== weekdayOf(from) ? date : merged ? null : addDays(date, days);
  }

  return { timing: placeAt(target, first, zone), rule, moveDate };
}

/** A weekly rule swaps the dragged weekday; an nth-weekday rule takes the new date's. */
function movedRule(rule: RepeatRule, from: LocalDate, to: LocalDate): RepeatRule {
  const was = weekdayOf(from);
  const now = weekdayOf(to);
  if (from === to) return rule;
  if (rule.freq === "weekly" && was !== now) {
    const days = rule.days.includes(now)
      ? rule.days.filter((d) => d !== was)
      : rule.days.map((d) => (d === was ? now : d));
    return { ...rule, days: WEEKDAYS.filter((d) => days.includes(d)) };
  }
  if (rule.freq === "monthly" && rule.on.kind === "weekday") {
    const [y = 0, m = 1, day = 1] = to.split("-").map(Number);
    const lastDay = new Date(utcMs(y, m + 1, 0, 0, 0, 0)).getUTCDate();
    const nth =
      day >= 29 || (rule.on.nth === -1 && day > lastDay - 7)
        ? -1
        : (Math.ceil(day / 7) as 1 | 2 | 3 | 4);
    return { ...rule, on: { kind: "weekday", nth, day: now } };
  }
  return rule;
}

/**
 * The new start of a monthly "on day N" or yearly series: shifted by the months (years) moved, on
 * the new day (and month).
 * shortcut: a day the month lacks (Feb 29 the year) rolls forward one month (year), which shifts
 * an interval > 1 rule's phase; step by the interval if such series show up.
 */
function reanchor(
  freq: "monthly" | "yearly",
  start: LocalDate,
  from: LocalDate,
  to: LocalDate,
): LocalDate {
  const [sy = 0, sm = 1] = start.split("-").map(Number);
  const [fy = 0, fm = 1] = from.split("-").map(Number);
  const [ty = 0, tm = 1, td = 1] = to.split("-").map(Number);
  for (let k = 0; ; k++) {
    const ms =
      freq === "monthly"
        ? utcMs(sy, sm + (ty - fy) * 12 + tm - fm + k, td, 0, 0, 0)
        : utcMs(sy + ty - fy + k, tm, td, 0, 0, 0);
    const date = new Date(ms).toISOString().slice(0, 10);
    if (Number(date.slice(8)) === td) return LocalDateSchema.parse(date);
  }
}

/** `target`'s wall time (timed) or length (all-day), on `date`. */
function placeAt(target: EventTiming, date: LocalDate, zone: TimeZoneId | null): EventTiming {
  const length = lengthMs(target);
  if (target.kind === "all_day") {
    return { kind: "all_day", startDate: date, endDate: addDays(date, length / DAY_MS) };
  }
  const z = zone ?? target.timeZone;
  const at = Date.parse(target.start);
  const wall = at + zoneOffsetMs(at, z);
  const minutes = Math.floor((((wall % DAY_MS) + DAY_MS) % DAY_MS) / 60_000);
  const start = wallTimeToInstant(date, minutes, z);
  return { kind: "timed", start, end: canonicalInstant(Date.parse(start) + length), timeZone: z };
}

/** The occurrence the series generates on `date` (its local start date), if any. */
function occurrenceOn(
  series: { timing: EventTiming; rule: RepeatRule },
  date: LocalDate,
): Occurrence | undefined {
  const zone = zoneOf(series.timing) ?? UTC;
  const range = {
    start: wallTimeToInstant(date, 0, zone),
    end: wallTimeToInstant(addDays(date, 1), 0, zone),
  };
  return occurrences(series, range, zone).find((o) => dateOf(o.originalStart, zone) === date);
}

function update(id: EventId, fields: SeriesFields): SeriesWrite[] {
  return Object.keys(fields).length > 0 ? [{ op: "update", id, fields }] : [];
}

function samePattern(a: RepeatRule, b: RepeatRule): boolean {
  const never = { kind: "never" } as const;
  return formatRule({ ...a, end: never }) === formatRule({ ...b, end: never });
}

/** Compared by value; the zone also tells the kinds apart (all-day has none). */
function sameTiming(a: EventTiming, b: EventTiming): boolean {
  return zoneOf(a) === zoneOf(b) && startMs(a) === startMs(b) && lengthMs(a) === lengthMs(b);
}

const zoneOf = (t: EventTiming) => (t.kind === "timed" ? t.timeZone : null);
const startMs = (t: EventTiming) => Date.parse(t.kind === "timed" ? t.start : t.startDate);
const lengthMs = (t: EventTiming) =>
  Date.parse(t.kind === "timed" ? t.end : t.endDate) - startMs(t);

/** A stored date as it is; an instant as its local date in `zone`. */
function dateOf(value: Instant | LocalDate, zone: TimeZoneId | null): LocalDate {
  if (LocalDateSchema.safeParse(value).success) return value as LocalDate;
  return LocalDateSchema.parse(localDateAt(Date.parse(value), zone ?? UTC));
}

/** The last second of `date` in `zone`, so a timed UNTIL keeps that whole date. */
function endOfDay(date: LocalDate, zone: TimeZoneId): Instant {
  return canonicalInstant(Date.parse(wallTimeToInstant(addDays(date, 1), 0, zone)) - 1000);
}

function weekdayOf(date: LocalDate): Weekday {
  return WEEKDAYS[(new Date(date).getUTCDay() + 6) % 7]!; // getUTCDay: 0 = Sunday
}
