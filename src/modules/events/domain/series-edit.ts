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
  countBefore,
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
    | "alsoLifeAreaIds"
    | "areaGuess"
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
/** "Does not repeat" on an occurrence; `fields` (the card's changes) never holds `rule`. */
export interface StopEdit {
  series: StoredEvent; // rule !== null
  exceptions: StoredEvent[]; // every row with recurringEventId === series.id
  chosen: Occurrence; // as the series generates it
  fields: SeriesFields;
  newId: EventId;
}

const DAY_MS = 86_400_000;
const UTC = TimeZoneIdSchema.parse("UTC");

/** The writes, in order: inserts, then updates, then deletes (exceptions before their series). */
export function planSeriesEdit(edit: SeriesEdit): SeriesWrite[] {
  const { series, exceptions, chosen, change } = edit;
  const rule = series.rule;
  if (!rule) throw new Error("planSeriesEdit needs a series");
  const oldZone = zoneOf(series.timing);
  const chosenDate = dateOf(chosen.originalStart, oldZone);
  // On the first occurrence "This and following" is All events.
  if (edit.scope === "following" && countBefore({ timing: series.timing, rule }, chosenDate) > 0) {
    return planFollowing(edit, rule, chosenDate);
  }
  if (change.kind === "delete") {
    return [...exceptions, series].map(({ id }): SeriesWrite => ({ op: "delete", id }));
  }

  const { timing, given, shared } = splitChange(change.fields);
  if (!timing && !given) return [series, ...exceptions].flatMap((r) => update(r.id, shared));

  const { shown } = chosenRow(exceptions, chosen, oldZone);
  const next = reshape(
    series.timing,
    rule,
    chosenDate,
    shown,
    timing ?? chosen.timing,
    given,
    false,
  );
  const seriesFields: SeriesFields = { ...shared };
  if (!sameTiming(next.timing, series.timing)) seriesFields.timing = next.timing;
  if (formatRule(next.rule) !== formatRule(rule)) seriesFields.rule = next.rule;

  const updates = update(series.id, seriesFields);
  const deletes: SeriesWrite[] = [];
  const keptOn = keptDay(timing, shown, chosenDate, next);
  for (const e of exceptions) {
    const key = e.originalStart!;
    const date = next.moveDate(dateOf(key, oldZone));
    const now = date && occurrenceOn(next, date);
    if (!now) {
      deletes.push({ op: "delete", id: e.id });
      continue;
    }
    // The chosen exception takes the new time; others only if they still sat on their occurrence.
    const isChosen = timing !== undefined && Date.parse(key) === Date.parse(chosen.originalStart);
    const unmoved =
      isChosen ||
      (e.timing.kind === series.timing.kind &&
        startMs(e.timing) === Date.parse(key) &&
        lengthMs(e.timing) === lengthMs(series.timing));
    const to = isChosen && keptOn ? keptOn : now.timing;
    const fields: SeriesFields = { ...shared };
    if (Date.parse(now.originalStart) !== Date.parse(key)) fields.originalStart = now.originalStart;
    if (unmoved && !sameTiming(e.timing, to)) fields.timing = to;
    updates.push(...update(e.id, fields));
  }
  return [...updates, ...deletes];
}

/**
 * This and following, past the first occurrence: the series ends the day before the cut and a new
 * series starts where the chosen occurrence lands. Cancelled exceptions from the cut move to it;
 * changed ones (and the chosen one, whose fields the new series takes) are deleted, except a chosen
 * one moved to another day whose day the change keeps: it moves to the new series at `target`.
 */
function planFollowing(edit: SeriesEdit, rule: RepeatRule, chosenDate: LocalDate): SeriesWrite[] {
  const { series, exceptions, chosen, change } = edit;
  const oldZone = zoneOf(series.timing);
  const keyDate = (e: StoredEvent) => dateOf(e.originalStart!, oldZone);
  const remove = (e: StoredEvent): SeriesWrite => ({ op: "delete", id: e.id });
  if (change.kind === "delete") {
    return [
      endBefore(series, rule, chosenDate),
      ...exceptions.filter((e) => keyDate(e) >= chosenDate).map(remove),
    ];
  }

  const { timing, given, shared } = splitChange(change.fields);
  const { own, shown } = chosenRow(exceptions, chosen, oldZone);
  const target = timing ?? own?.timing ?? chosen.timing;
  const next = reshape(chosen.timing, rule, chosenDate, shown, target, given, true);
  const first = dateOf(startOf(next.timing), zoneOf(next.timing));
  const cut = first < chosenDate ? first : chosenDate;
  // A cut at or before the series start would leave the old row with no occurrence.
  const before = countBefore({ timing: series.timing, rule }, cut);
  if (before === 0) return planSeriesEdit({ ...edit, scope: "all" });
  if (!given && rule.end.kind === "count") {
    const count = rule.end.count - before;
    next.rule = { ...next.rule, end: { kind: "count", count } };
  }

  const id = edit.newId();
  const writes: SeriesWrite[] = [
    {
      op: "insert",
      row: {
        id,
        timing: next.timing,
        ...baseFields(own ?? series),
        ...shared,
        cancelled: false,
        rule: next.rule,
        recurringEventId: null,
        originalStart: null,
        taskId: null,
      },
    },
    endBefore(series, rule, cut),
  ];
  const deletes: SeriesWrite[] = [];
  const keptOn = keptDay(target, shown, chosenDate, next);
  for (const e of exceptions) {
    if (keyDate(e) < cut) continue;
    const kept = keptOn && e === own;
    const date = e.cancelled || kept ? next.moveDate(keyDate(e)) : null;
    const now = date && occurrenceOn(next, date);
    if (!now) {
      deletes.push(remove(e));
      continue;
    }
    const fields: SeriesFields = { ...shared, recurringEventId: id };
    if (Date.parse(now.originalStart) !== Date.parse(e.originalStart!)) {
      fields.originalStart = now.originalStart;
    }
    if (kept && !sameTiming(e.timing, target)) fields.timing = target;
    writes.push({ op: "update", id: e.id, fields });
  }
  return [...writes, ...deletes];
}

/**
 * Stopping a series at the chosen occurrence (spec §5.2): the series ends the day before it, and
 * exceptions from that date on go; the chosen occurrence (its exception's values, if any, plus
 * `fields`) stays as a one-off. On the first occurrence the series row itself becomes the one-off.
 * Exceptions are deleted before the series update, so a series never loses its rule while it has some.
 */
export function planStopSeries(edit: StopEdit): SeriesWrite[] {
  const { series, exceptions, chosen } = edit;
  const rule = series.rule;
  if (!rule) throw new Error("planStopSeries needs a series");
  if (edit.fields.rule !== undefined) throw new Error("A stop takes no new rule");
  const zone = zoneOf(series.timing);
  const chosenDate = dateOf(chosen.originalStart, zone);
  const { timing: changed, shared } = splitChange(edit.fields);
  const { own } = chosenRow(exceptions, chosen, zone);
  const timing = changed ?? own?.timing ?? chosen.timing;
  const remove = (e: StoredEvent): SeriesWrite => ({ op: "delete", id: e.id });

  if (countBefore({ timing: series.timing, rule }, chosenDate) === 0) {
    const fields: SeriesFields = { ...(own && baseFields(own)), ...shared, rule: null };
    if (!sameTiming(timing, series.timing)) fields.timing = timing;
    return [...exceptions.map(remove), { op: "update", id: series.id, fields }];
  }
  return [
    {
      op: "insert",
      row: {
        id: edit.newId,
        timing,
        ...baseFields(own ?? series),
        ...shared,
        cancelled: false,
        rule: null,
        recurringEventId: null,
        originalStart: null,
        taskId: null,
      },
    },
    ...exceptions.filter((e) => dateOf(e.originalStart!, zone) >= chosenDate).map(remove),
    endBefore(series, rule, chosenDate),
  ];
}

/** The series' rule ending the day before `cut`: the end of that day in its zone, or that date. */
function endBefore(series: StoredEvent, rule: RepeatRule, cut: LocalDate): SeriesWrite {
  const zone = zoneOf(series.timing);
  const last = addDays(cut, -1);
  const until = zone ? endOfDay(last, zone) : last;
  return {
    op: "update",
    id: series.id,
    fields: { rule: { ...rule, end: { kind: "until", until } } },
  };
}

/** The values a new row made from `row` starts with. */
function baseFields(row: StoredEvent) {
  const { title, notes, location, meetingLink, busy, lifeAreaId, areaSetByUser } = row;
  const { alsoLifeAreaIds, areaGuess } = row;
  return {
    title,
    notes,
    location,
    meetingLink,
    busy,
    lifeAreaId,
    alsoLifeAreaIds,
    areaGuess,
    areaSetByUser,
  };
}

/**
 * The writes that restore `before`: in reverse order, an insert becomes a delete, a delete an
 * insert of the old row (its `createdAt` and import links too), an update one of the old values.
 */
export function invertWrites(
  writes: readonly SeriesWrite[],
  before: ReadonlyMap<EventId, StoredEvent>,
  importIds: ReadonlyMap<EventId, string[]>,
): SeriesWrite[] {
  return [...writes].reverse().map((w): SeriesWrite => {
    if (w.op === "insert") return { op: "delete", id: w.row.id };
    const row = before.get(w.id);
    if (!row) throw new Error(`invertWrites: no row ${w.id}`);
    if (w.op === "update") {
      const keys = Object.keys(w.fields) as (keyof SeriesFields)[];
      return { op: "update", id: w.id, fields: Object.fromEntries(keys.map((k) => [k, row[k]])) };
    }
    const { updatedAt: _updatedAt, ...restored } = row;
    const ids = importIds.get(w.id);
    return ids?.length
      ? { op: "insert", row: restored, importIds: ids }
      : { op: "insert", row: restored };
  });
}

/** Keys that say which row is which never spread from a change to every row. */
function splitChange(fields: SeriesFields) {
  const {
    timing,
    rule,
    cancelled: _cancelled,
    recurringEventId: _series,
    originalStart: _key,
    ...shared
  } = fields;
  if (rule === null) throw new Error("Stopping a series is not a scope edit");
  return { timing, given: rule, shared };
}

/** The chosen occurrence's exception, if any, and the date it is shown on: a move counts from there. */
function chosenRow(
  exceptions: readonly StoredEvent[],
  chosen: Occurrence,
  zone: TimeZoneId | null,
) {
  const key = Date.parse(chosen.originalStart);
  const own = exceptions.find((e) => Date.parse(e.originalStart!) === key);
  return { own, shown: dateOf(startOf((own ?? chosen).timing), zone) };
}

/**
 * `target`, when the chosen occurrence is shown off its own date (a moved exception) and the change
 * keeps that shown day: it stays an exception there instead of going back to the rule's date.
 */
function keptDay(
  target: EventTiming | undefined,
  shown: LocalDate,
  chosenDate: LocalDate,
  next: Reshaped,
): EventTiming | undefined {
  return target && shown !== chosenDate && !next.dayMove ? target : undefined;
}

interface Reshaped {
  timing: EventTiming;
  rule: RepeatRule;
  /** The change moves the chosen occurrence off the day it is shown on. */
  dayMove: boolean;
  /** Where an exception's original date now falls; null drops the exception. */
  moveDate: (date: LocalDate) => LocalDate | null;
}

/**
 * The series after the occurrence of rule date `was`, shown on `shown`, moves to `target` (or the
 * rule becomes `given`). Days moved count from `shown`; rule days and anchors change from `was`.
 * `current` is the series' timing, or for a split the chosen occurrence's: the new series then
 * starts where that occurrence lands.
 */
function reshape(
  current: EventTiming,
  old: RepeatRule,
  was: LocalDate,
  shown: LocalDate,
  target: EventTiming,
  given: RepeatRule | undefined,
  split: boolean,
): Reshaped {
  const oldZone = zoneOf(current);
  // Rule math in the series' zone; an all-day series becoming timed takes the new zone.
  const zone = target.kind === "timed" ? (oldZone ?? target.timeZone) : null;
  const to = dateOf(startOf(target), zone);
  const days = (Date.parse(to) - Date.parse(shown)) / DAY_MS;
  const start = dateOf(startOf(current), oldZone);

  // A time-only change (the shown date kept) never touches the rule's days.
  const dayMove = shown !== to;
  const moved = dayMove ? movedRule(old, was, to) : old;
  let rule = given ?? moved;
  const newPattern = !samePattern(rule, old);
  const anchoredByDay = old.freq === "yearly" || (old.freq === "monthly" && old.on.kind === "day");
  // The rule's anchor (the start's day, or month and day; or the nth weekday) against the new date.
  const anchorPart = old.freq === "yearly" ? 5 : 8;
  const anchorChanged =
    old.freq === "monthly" && old.on.kind === "weekday"
      ? !samePattern(moved, old)
      : anchoredByDay && dayMove && start.slice(anchorPart) !== to.slice(anchorPart);
  const shapeChanged =
    target.kind !== current.kind || (given !== undefined && newPattern) || anchorChanged;

  let moveDate: Reshaped["moveDate"] = (date) => date;
  if (shapeChanged) moveDate = () => null;
  else if (old.freq === "daily") moveDate = (date) => addDays(date, days);
  else if (old.freq === "weekly" && dayMove && weekdayOf(was) !== weekdayOf(to)) {
    const merged = old.days.includes(weekdayOf(to));
    // Every week is generated: by the days dragged (from the rule date), whatever the week start.
    // Every nth week: to the new weekday within the same rule week, where the new rule generates it.
    const sinceWeekStart = (d: LocalDate) =>
      (WEEKDAYS.indexOf(weekdayOf(d)) - WEEKDAYS.indexOf(old.weekStart) + 7) % 7;
    const shift =
      old.interval === 1
        ? (Date.parse(to) - Date.parse(was)) / DAY_MS
        : sinceWeekStart(to) - sinceWeekStart(was);
    moveDate = (date) =>
      weekdayOf(date) !== weekdayOf(was) ? date : merged ? null : addDays(date, shift);
  }

  let first = start;
  // A merged day falls back to the split's own date, snapped onto the rule below.
  if (split) first = moveDate(start) ?? (shapeChanged ? to : start);
  else if (!given && old.freq === "daily") first = addDays(start, days);
  else if (!given && anchoredByDay && anchorChanged) first = reanchor(old.freq, start, was, to);
  // A weekly split moved later still starts at the chosen date, so the days between stay.
  if (split && old.freq === "weekly" && !shapeChanged && first > start) first = start;
  // The expander always shows the start, so it must be a date the rule produces.
  if (split || newPattern) first = firstRuleDate(rule, first, first) ?? first;
  const timing = placeAt(target, first, zone);

  // A timed UNTIL becomes the end of its local date (shifted with a daily start) when the start moves.
  if (rule.end.kind === "until" && (given || !sameStart(timing, current))) {
    const last = addDays(
      dateOf(rule.end.until, oldZone),
      !given && old.freq === "daily" ? days : 0,
    );
    rule = { ...rule, end: { kind: "until", until: zone ? endOfDay(last, zone) : last } };
  }
  return { timing, rule: endNotBefore(rule, timing), moveDate, dayMove };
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
  // shortcut: a split on the spring-forward day, from a series inside the skipped hour (2:30am), carries
  // the pushed 3:30am on, because a stored start is an instant; upgrade if starts ever store a wall time.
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

function sameStart(a: EventTiming, b: EventTiming): boolean {
  return zoneOf(a) === zoneOf(b) && startMs(a) === startMs(b);
}

const zoneOf = (t: EventTiming) => (t.kind === "timed" ? t.timeZone : null);
const startOf = (t: EventTiming) => (t.kind === "timed" ? t.start : t.startDate);
const startMs = (t: EventTiming) => Date.parse(startOf(t));
const lengthMs = (t: EventTiming) =>
  Date.parse(t.kind === "timed" ? t.end : t.endDate) - startMs(t);

/** A stored date as it is; an instant as its local date in `zone`. */
function dateOf(value: Instant | LocalDate, zone: TimeZoneId | null): LocalDate {
  if (LocalDateSchema.safeParse(value).success) return value as LocalDate;
  return LocalDateSchema.parse(localDateAt(Date.parse(value), zone ?? UTC));
}

/**
 * `rule` ending no earlier than the start's local date (in its zone): an end picked before the start
 * (a start moved onto the rule, a viewer zone a day behind) ends the series on that date instead.
 */
export function endNotBefore(rule: RepeatRule, timing: EventTiming): RepeatRule {
  if (rule.end.kind !== "until") return rule;
  const zone = zoneOf(timing);
  const first = dateOf(startOf(timing), zone);
  if (dateOf(rule.end.until, zone) >= first) return rule;
  return { ...rule, end: { kind: "until", until: zone ? endOfDay(first, zone) : first } };
}

/** The last second of `date` in `zone`, so a timed UNTIL keeps that whole date. */
export function endOfDay(date: LocalDate, zone: TimeZoneId): Instant {
  return canonicalInstant(Date.parse(wallTimeToInstant(addDays(date, 1), 0, zone)) - 1000);
}

function weekdayOf(date: LocalDate): Weekday {
  return WEEKDAYS[(new Date(date).getUTCDay() + 6) % 7]!; // getUTCDay: 0 = Sunday
}
