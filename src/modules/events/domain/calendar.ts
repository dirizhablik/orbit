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

/** Stage 2's agenda row. Kept until Today and Week move to the calendar (3a Task 8). */
export interface AgendaItem {
  key: string;
  kind: "event" | "due";
  title: string;
  allDay: boolean;
  start: Instant | null;
  end: Instant | null;
  lifeAreaId: LifeAreaId | null;
  source: "google" | "canvas";
}

export interface AgendaDay {
  date: LocalDate;
  items: AgendaItem[];
}

/** Stage 2's agenda, as a view of `buildCalendar`. Removed in 3a Task 8. */
export function buildAgenda(input: Omit<Parameters<typeof buildCalendar>[0], "now">): AgendaDay[] {
  return buildCalendar({ ...input, now: localMidnightInstant(input.from, input.zone) }).map(
    (day) => {
      const row = (item: CalendarItem): AgendaItem => {
        const t = item.timing;
        return {
          key: item.key,
          kind: item.kind,
          title: item.title,
          allDay: t.kind === "all_day",
          start: t.kind === "timed" ? t.start : t.kind === "due" ? t.at : null,
          end: t.kind === "timed" ? t.end : null,
          lifeAreaId: item.lifeAreaId,
          source: item.source,
        };
      };
      const timed = [...day.timed, ...day.due.filter((item) => dueRank(item) === 0)].sort(
        (a, b) => startMs(a) - startMs(b),
      );
      const dateOnly = day.due.filter((item) => dueRank(item) === 1);
      return { date: day.date, items: [...day.allDay, ...timed, ...dateOnly].map(row) };
    },
  );
}

const dueRank = (item: CalendarItem) =>
  item.timing.kind === "due" && item.timing.at === null ? 1 : 0;

function startMs(item: CalendarItem): number {
  const t = item.timing;
  if (t.kind === "timed") return Date.parse(t.start);
  if (t.kind === "due" && t.at !== null) return Date.parse(t.at);
  return 0;
}

/** The profile zone's today, as the local days `[today, today+1)`. `nowMs` is the injected clock. */
export function todayRange(nowMs: number, zone: TimeZoneId): { from: LocalDate; to: LocalDate } {
  const from = LocalDateSchema.parse(localDateAt(nowMs, zone));
  return { from, to: nextDate(from) };
}

/** The 7 local days of the week containing `nowMs` in `zone`, starting on `weekStartsOn`. */
export function weekRange(
  nowMs: number,
  zone: TimeZoneId,
  weekStartsOn: "monday" | "sunday",
): { from: LocalDate; to: LocalDate } {
  const today = todayRange(nowMs, zone).from;
  const weekday = new Date(Date.parse(today)).getUTCDay(); // 0 = Sunday; a LocalDate parses as UTC midnight
  const back = weekStartsOn === "monday" ? (weekday + 6) % 7 : weekday;
  const from = addDays(today, -back);
  return { from, to: addDays(from, 7) };
}

function localDates(from: LocalDate, to: LocalDate): LocalDate[] {
  const dates: LocalDate[] = [];
  for (let date = from; date < to; date = nextDate(date)) dates.push(date);
  return dates;
}

function nextDate(date: LocalDate): LocalDate {
  return addDays(date, 1);
}

function addDays(date: LocalDate, days: number): LocalDate {
  return LocalDateSchema.parse(
    new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10),
  );
}
