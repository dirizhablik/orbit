import type { CalendarSource } from "@/modules/integrations/domain/calendar-connection";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  LocalDateSchema,
  localDateAt,
  localMidnightInstant,
  rangesOverlap,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { isOpenTask, missedStart, taskAreaId, type Task } from "@/modules/tasks/domain";
import { eventInstantRange, type EventTiming } from "./event";
import { addDays } from "./navigation";
import type { EventRef } from "./edit";
import { describeRule, occurrences, type RepeatRule } from "./recurrence";
import type { EventOrigin, StoredEvent } from "./stored-event";

type EventWithOrigin = StoredEvent & { origin: EventOrigin | null };

/** How an item sits in time: an instant range, all-day local dates (end exclusive), or a due. */
export type CalendarTiming =
  | { kind: "timed"; start: Instant; end: Instant }
  | { kind: "all_day"; startDate: LocalDate; endDate: LocalDate }
  | { kind: "due"; at: Instant | null; date: LocalDate };

/** One thing on the calendar: an Orbit event or a due task. */
export interface CalendarItem {
  key: string;
  kind: "event" | "due";
  title: string;
  timing: CalendarTiming;
  lifeAreaId: LifeAreaId | null;
  /** Extra areas the item counts for (never `lifeAreaId`); empty for due items. */
  alsoLifeAreaIds: readonly LifeAreaId[];
  /** How sure Orbit was of the areas; null when the user set them (and for due items). */
  areaGuess: "confident" | "unsure" | "none" | null;
  /** Where an imported item came from; null for events made in Orbit. */
  origin: { provider: "google" | "canvas"; calendarName: string } | null;
  /** The origin calendar's color (#rrggbb) while that source still exists, for items without an area. */
  sourceColor: string | null;
  location: string | null;
  notes: string | null;
  meetingLink: string | null;
  busy: boolean;
  /** Events only (null for due items): what an edit targets. */
  ref: EventRef | null;
  /** Occurrences and exceptions: the series' rule text (describeRule); "Repeating event" when the series isn't loaded. */
  repeat: string | null;
  /**
   * Occurrences and exceptions: the series' rule, its `until` as the date in the series' zone (as the
   * card picks it); null for one-offs and when the series isn't loaded.
   */
  rule: RepeatRule | null;
  /** The series' first occurrence (or its exception): "This and following" is All events there. */
  firstOfSeries: boolean;
  /** Due items only: due before `now`. */
  overdue: boolean;
  /** The task behind this item: an event that is a task's block, or a due task with its own block. */
  task: { id: TaskId; done: boolean; blockStart: Instant | null; missed: boolean } | null;
}

export interface CalendarDay {
  date: LocalDate;
  /** All-day events touching the day. */
  allDay: CalendarItem[];
  /** Timed events touching the day, by start. */
  timed: CalendarItem[];
  /** Due items on the day: timed by due time, then date-only. */
  due: CalendarItem[];
}

/**
 * Lays Orbit's events (series expanded in the viewer's `zone`) and due tasks out on the local
 * days `[from, to)`. Cancelled exceptions and closed tasks are dropped; tasks from a calendar that
 * isn't included are too. A series occurrence replaced by an exception (`exceptionKeys`) is hidden.
 */
export function buildCalendar(input: {
  events: readonly EventWithOrigin[];
  series: readonly EventWithOrigin[];
  exceptionKeys: readonly { recurringEventId: string; originalStart: string }[];
  tasks: readonly Task[];
  sources: readonly CalendarSource[];
  areas: readonly LifeArea[];
  from: LocalDate;
  to: LocalDate;
  zone: TimeZoneId;
  now: Instant;
}): CalendarDay[] {
  const { zone, areas } = input;
  const nowMs = Date.parse(input.now);
  const today = localDateAt(nowMs, zone);
  const included = new Map(
    input.sources
      .filter((source) => source.included)
      .map((source) => [source.id as string, { source }]),
  );

  const days = localDates(input.from, input.to).map((date) => ({
    day: { date, allDay: [], timed: [], due: [] } as CalendarDay,
    range: {
      start: localMidnightInstant(date, zone),
      end: localMidnightInstant(nextDate(date), zone),
    },
  }));
  const dayOf = new Map(days.map((entry) => [entry.day.date as string, entry.day]));

  const taskById = new Map(input.tasks.map((task) => [task.id as string, task]));
  const linked = (event: EventWithOrigin): CalendarItem["task"] => {
    const task = event.taskId === null ? undefined : taskById.get(event.taskId);
    if (!task || event.timing.kind !== "timed") return null;
    return {
      id: task.id,
      done: task.status === "done",
      blockStart: event.timing.start,
      missed: false,
    };
  };

  const colorOf = (origin: EventOrigin | null) =>
    input.sources.find((source) => source.id === origin?.calendarSourceId)?.color ?? null;
  const place = (
    key: string,
    event: EventWithOrigin,
    t: EventTiming,
    origin: EventOrigin | null,
    ref: EventRef,
    rule: EventWithOrigin | null | undefined,
    originalStart: string | null,
  ) => {
    const item: CalendarItem = {
      key,
      kind: "event",
      title: event.title,
      timing:
        t.kind === "timed"
          ? { kind: "timed", start: t.start, end: t.end }
          : { kind: "all_day", startDate: t.startDate, endDate: t.endDate },
      lifeAreaId: event.lifeAreaId,
      alsoLifeAreaIds: event.alsoLifeAreaIds,
      // Sorted by the user means no guess, whatever an older write left.
      areaGuess: event.areaSetByUser ? null : event.areaGuess,
      origin: origin && { provider: origin.provider, calendarName: origin.calendarName },
      sourceColor: colorOf(origin),
      location: event.location,
      notes: event.notes,
      meetingLink: event.meetingLink,
      busy: event.busy,
      ref,
      repeat: rule?.rule
        ? describeRule(rule.rule, rule.timing, zone)
        : rule === null
          ? null
          : "Repeating event",
      rule: rule?.rule ? untilAsDate(rule.rule, rule.timing, zone) : null,
      // A series' first occurrence is its start (recurrence yields the start first).
      firstOfSeries:
        !!rule &&
        originalStart !== null &&
        Date.parse(originalStart) === Date.parse(startOf(rule.timing)),
      overdue: false,
      task: linked(event),
    };
    const range = eventInstantRange(t, zone);
    for (const { day, range: dayRange } of days) {
      if (rangesOverlap(range, dayRange)) (t.kind === "timed" ? day.timed : day.allDay).push(item);
    }
  };

  const replaced = new Set(
    input.exceptionKeys.map((k) => `${k.recurringEventId} ${k.originalStart}`),
  );
  const seriesById = new Map(input.series.map((s) => [s.id as string, s]));
  const fullRange = {
    start: localMidnightInstant(input.from, zone),
    end: localMidnightInstant(input.to, zone),
  };
  for (const event of input.events) {
    if (event.cancelled) continue;
    const seriesId = event.recurringEventId;
    if (seriesId === null || event.originalStart === null) {
      place(
        `event:${event.id}`,
        event,
        event.timing,
        event.origin,
        { kind: "event", id: event.id },
        null,
        null,
      );
    } else {
      const series = seriesById.get(seriesId);
      const origin = event.origin ?? series?.origin ?? null;
      place(
        `event:${seriesId}:${event.originalStart}`,
        event,
        event.timing,
        origin,
        { kind: "event", id: event.id },
        series,
        event.originalStart,
      );
    }
  }
  for (const series of input.series) {
    if (series.rule === null) continue;
    for (const o of occurrences({ timing: series.timing, rule: series.rule }, fullRange, zone)) {
      if (replaced.has(`${series.id} ${o.originalStart}`)) continue;
      const ref: EventRef = {
        kind: "occurrence",
        seriesId: series.id,
        originalStart: o.originalStart,
      };
      const key = `event:${series.id}:${o.originalStart}`;
      place(key, series, o.timing, series.origin, ref, series, o.originalStart);
    }
  }

  for (const task of input.tasks) {
    // Orbit tasks have no calendar source: they show as events, never as due items.
    const found = task.calendarSourceId ? included.get(task.calendarSourceId) : undefined;
    const due = task.due;
    if (!found || due === null || !isOpenTask(task)) continue;
    const at = due.kind === "instant" ? due.at : null;
    const date = LocalDateSchema.parse(
      due.kind === "instant" ? localDateAt(Date.parse(due.at), zone) : due.date,
    );
    dayOf.get(date)?.due.push({
      key: `task:${task.id}`,
      kind: "due",
      title: task.title,
      timing: { kind: "due", at, date },
      lifeAreaId: taskAreaId(task, found.source, areas),
      alsoLifeAreaIds: [],
      areaGuess: null,
      origin: { provider: "canvas", calendarName: "Canvas" },
      sourceColor: found.source.color,
      location: null,
      notes: null,
      meetingLink: null,
      busy: false,
      ref: null,
      repeat: null,
      rule: null,
      firstOfSeries: false,
      overdue: at !== null ? Date.parse(at) < nowMs : date < today,
      task: {
        id: task.id,
        done: false,
        blockStart: task.block?.start ?? null,
        missed: missedStart(task, input.now) !== null,
      },
    });
  }

  return days.map(({ day }) => ({
    date: day.date,
    allDay: day.allDay,
    timed: day.timed.sort((a, b) => startMs(a) - startMs(b)),
    // Timed dues by time, then date-only (start 0 would sort first, so they rank after).
    due: day.due.sort((a, b) => dueRank(a) - dueRank(b) || startMs(a) - startMs(b)),
  }));
}

const dueRank = (item: CalendarItem) =>
  item.timing.kind === "due" && item.timing.at === null ? 1 : 0;

const startOf = (t: EventTiming) => (t.kind === "timed" ? t.start : t.startDate);

function startMs(item: CalendarItem): number {
  const t = item.timing;
  if (t.kind === "timed") return Date.parse(t.start);
  if (t.kind === "due" && t.at !== null) return Date.parse(t.at);
  return 0;
}

function localDates(from: LocalDate, to: LocalDate): LocalDate[] {
  const dates: LocalDate[] = [];
  for (let date = from; date < to; date = nextDate(date)) dates.push(date);
  return dates;
}

function nextDate(date: LocalDate): LocalDate {
  return addDays(date, 1);
}

/** A timed `until` as its local date in the series' zone (an all-day series: the viewer's). */
function untilAsDate(rule: RepeatRule, timing: EventTiming, viewer: TimeZoneId): RepeatRule {
  const { end } = rule;
  if (end.kind !== "until" || LocalDateSchema.safeParse(end.until).success) return rule;
  const zone = timing.kind === "timed" ? timing.timeZone : viewer;
  const until = LocalDateSchema.parse(localDateAt(Date.parse(end.until), zone));
  return { ...rule, end: { kind: "until", until } };
}
