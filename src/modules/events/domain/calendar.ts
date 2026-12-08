import { resolveAreaId } from "@/modules/integrations/domain/areas";
import type { CalendarSource } from "@/modules/integrations/domain/calendar-connection";
import type { StoredEvent, StoredTask } from "@/modules/integrations/domain/synced-items";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  LocalDateSchema,
  localDateAt,
  localMidnightInstant,
  rangesOverlap,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { isOpenTask } from "@/modules/tasks/domain";
import { eventInstantRange } from "./event";
import { addDays } from "./navigation";

/** How an item sits in time: an instant range, all-day local dates (end exclusive), or a due. */
export type CalendarTiming =
  | { kind: "timed"; start: Instant; end: Instant }
  | { kind: "all_day"; startDate: LocalDate; endDate: LocalDate }
  | { kind: "due"; at: Instant | null; date: LocalDate };

/** One thing on the calendar: a synced event or a due task. */
export interface CalendarItem {
  key: string;
  kind: "event" | "due";
  title: string;
  timing: CalendarTiming;
  lifeAreaId: LifeAreaId | null;
  source: "google" | "canvas";
  /** The calendar's name; "Canvas" for Canvas. */
  sourceName: string;
  /** The calendar's own color (#rrggbb), for items without an area. */
  sourceColor: string | null;
  location: string | null;
  notes: string | null;
  busy: boolean;
  /** Due items only: due before `now`. */
  overdue: boolean;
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

const nameOf = (source: CalendarSource, event?: StoredEvent) =>
  event?.source === "google" ? source.name : "Canvas";

/**
 * Lays synced events and due tasks out on the local days `[from, to)` in `zone`.
 * Cancelled events and closed tasks are dropped, as is anything from a calendar
 * that isn't included. A shared invite on several calendars (same iCalUID and
 * start) shows once, from the first included calendar in `sources` order.
 */
export function buildCalendar(input: {
  events: readonly StoredEvent[];
  tasks: readonly StoredTask[];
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
      .map((source, order) => [source.id as string, { source, order }]),
  );

  const days = localDates(input.from, input.to).map((date) => ({
    day: { date, allDay: [], timed: [], due: [] } as CalendarDay,
    range: {
      start: localMidnightInstant(date, zone),
      end: localMidnightInstant(nextDate(date), zone),
    },
  }));
  const dayOf = new Map(days.map((entry) => [entry.day.date as string, entry.day]));

  // Recurring instances share an iCalUID (singleEvents=true), so dedupe per occurrence.
  const seen = new Set<string>();
  const events = input.events
    .flatMap((event) => {
      const found = included.get(event.calendarSourceId);
      return found && !event.cancelled ? [{ event, ...found }] : [];
    })
    .sort((a, b) => a.order - b.order)
    .filter(({ event }) => {
      if (event.icalUid === null) return true;
      const t = event.timing;
      const key = `${event.icalUid} ${t.kind === "timed" ? Date.parse(t.start) : t.startDate}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  for (const { event, source } of events) {
    const t = event.timing;
    const item: CalendarItem = {
      key: `event:${event.id}`,
      kind: "event",
      title: event.title,
      timing:
        t.kind === "timed"
          ? { kind: "timed", start: t.start, end: t.end }
          : { kind: "all_day", startDate: t.startDate, endDate: t.endDate },
      lifeAreaId: resolveAreaId(event.title, source, areas),
      source: event.source,
      sourceName: nameOf(source, event),
      sourceColor: source.color,
      location: event.location,
      notes: event.notes,
      busy: event.busy,
      overdue: false,
    };
    const range = eventInstantRange(t, zone);
    for (const { day, range: dayRange } of days) {
      if (rangesOverlap(range, dayRange)) (t.kind === "timed" ? day.timed : day.allDay).push(item);
    }
  }

  for (const task of input.tasks) {
    const found = included.get(task.calendarSourceId);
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
      lifeAreaId: resolveAreaId(task.title, found.source, areas),
      source: "canvas",
      sourceName: "Canvas",
      sourceColor: found.source.color,
      location: null,
      notes: null,
      busy: false,
      overdue: at !== null ? Date.parse(at) < nowMs : date < today,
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
