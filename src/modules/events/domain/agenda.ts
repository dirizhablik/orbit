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

/**
 * One row of the read-only agenda. All-day events have `allDay` and no
 * instants; a date-only due item is `kind: "due"` with `start: null`.
 */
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

/** Sort rank within a day: all-day events, then timed items by start, then date-only due. */
type Placed = { item: AgendaItem; rank: number };

/**
 * Lays synced events and due tasks out on the local days `[from, to)` in `zone`.
 * Cancelled events and closed tasks are dropped, as is anything from a calendar
 * that isn't included. A shared invite on several calendars (same iCalUID and
 * start) shows once, from the first included calendar in `sources` order.
 */
export function buildAgenda(input: {
  events: readonly StoredEvent[];
  tasks: readonly StoredTask[];
  sources: readonly CalendarSource[];
  areas: readonly LifeArea[];
  from: LocalDate;
  to: LocalDate;
  zone: TimeZoneId;
}): AgendaDay[] {
  const { zone, areas } = input;
  const included = new Map(
    input.sources
      .filter((source) => source.included)
      .map((source, order) => [source.id as string, { source, order }]),
  );

  const days = localDates(input.from, input.to).map((date) => ({
    date,
    range: {
      start: localMidnightInstant(date, zone),
      end: localMidnightInstant(nextDate(date), zone),
    },
    placed: [] as Placed[],
  }));
  const dayOf = new Map(days.map((day) => [day.date as string, day]));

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
    const timed = event.timing.kind === "timed" ? event.timing : null;
    const item: AgendaItem = {
      key: `event:${event.id}`,
      kind: "event",
      title: event.title,
      allDay: timed === null,
      start: timed?.start ?? null,
      end: timed?.end ?? null,
      lifeAreaId: resolveAreaId(event.title, source, areas),
      source: event.source,
    };
    const range = eventInstantRange(event.timing, zone);
    for (const day of days) {
      if (rangesOverlap(range, day.range)) day.placed.push({ item, rank: timed ? 1 : 0 });
    }
  }

  for (const task of input.tasks) {
    const found = included.get(task.calendarSourceId);
    const due = task.due;
    if (!found || due === null || !isOpenTask(task)) continue;
    const at = due.kind === "instant" ? due.at : null;
    const date = due.kind === "instant" ? localDateAt(Date.parse(due.at), zone) : due.date;
    dayOf.get(date)?.placed.push({
      item: {
        key: `task:${task.id}`,
        kind: "due",
        title: task.title,
        allDay: false,
        start: at,
        end: null,
        lifeAreaId: resolveAreaId(task.title, found.source, areas),
        source: "canvas",
      },
      rank: at === null ? 2 : 1,
    });
  }

  return days.map((day) => ({
    date: day.date,
    items: day.placed
      .sort((a, b) => a.rank - b.rank || startMs(a.item) - startMs(b.item))
      .map((placed) => placed.item),
  }));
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

const startMs = (item: AgendaItem) => (item.start === null ? 0 : Date.parse(item.start));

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
