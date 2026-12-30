import { basicsOfDay, heavyAfterMinute, type MealName } from "@/modules/basics/domain";
import { addDays, areaIdsOf, weekStartOf, type CalendarItem } from "@/modules/events/domain";
import { habitMatches } from "@/modules/insights/domain";
import {
  localDateAt,
  localMidnightInstant,
  zoneOffsetMs,
  type LocalDate,
  type TimeFormat,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { taskAreaId, type Task } from "@/modules/tasks/domain";
import type { AssistantContext } from "./answer";
import { freeStretches } from "./free-time";

/** How many local days after today the snapshot reaches. */
export const WINDOW_DAYS_AHEAD = 14;
export const MAX_SNAPSHOT_EVENTS = 300;
export const MAX_SNAPSHOT_TASKS = 100;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");
/** A minute of the day as "HH:MM"; 1440 is "00:00". */
const hhmm = (minute: number) => `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;

/** An instant as the zone's wall time, "YYYY-MM-DD HH:MM". */
export function localWall(instant: string, zone: TimeZoneId): string {
  const ms = Date.parse(instant);
  return new Date(ms + zoneOffsetMs(ms, zone)).toISOString().slice(0, 16).replace("T", " ");
}

export type SnapshotEvent = {
  id: string;
  title: string;
  /** Timed: "YYYY-MM-DD HH:MM". All-day: the first date "YYYY-MM-DD". */
  start: string;
  /** Timed: "YYYY-MM-DD HH:MM". All-day: the last date, inclusive. */
  end: string;
  allDay: boolean;
  /** Area names, main first. */
  areas: string[];
  from: "orbit" | "google" | "canvas";
  past: boolean;
};
export type SnapshotBasic = {
  kind: "meal" | "walk" | "sleep";
  name: string | null;
  start: string;
  end: string;
};
export type SnapshotTask = {
  id: string;
  title: string;
  due: LocalDate | null;
  minutes: number | null;
  area: string | null;
  scheduled: boolean;
};
export type AskSnapshot = {
  now: {
    date: LocalDate;
    weekday: string;
    time: string;
    zone: TimeZoneId;
    clock: TimeFormat;
    weekStartsOn: "monday" | "sunday";
  };
  window: { from: LocalDate; to: LocalDate };
  areas: string[];
  events: SnapshotEvent[];
  basics: SnapshotBasic[];
  tasks: SnapshotTask[];
  routine: { up: string; bed: string; meals: Record<MealName, string>; noHeavyWorkAfter: string };
  habits: { name: string; perWeek: number; doneThisWeek: number }[];
  /** Hours, to one decimal. */
  hours: { area: string; thisWeek: number; usualWeek: number }[];
  free: { start: string; end: string }[];
  leftOut: { events: number; tasks: number };
};
export type SnapshotRef = { kind: "event"; item: CalendarItem } | { kind: "task"; task: Task };
/** Short ids ("e1", "t1") to the real things, for one request. */
export type SnapshotRefs = ReadonlyMap<string, SnapshotRef>;

const hours = (minutes: number) => Math.round(minutes / 6) / 10;

/**
 * Turns the context's window into what the AI is sent (spec "What the AI is sent"): wall times in
 * the profile zone, short ids mapped back to the real items, and none of the private detail
 * (notes, locations, attendees, people, database ids, links).
 */
export function buildSnapshot(ctx: AssistantContext): {
  snapshot: AskSnapshot;
  refs: Map<string, SnapshotRef>;
} {
  const { zone, now } = ctx;
  const nowMs = Date.parse(now);
  const today = localDateAt(nowMs, zone) as LocalDate;
  const from = weekStartOf(today, ctx.weekStartsOn);
  const to = addDays(today, WINDOW_DAYS_AHEAD);
  const areaName = new Map(ctx.areas.map((a) => [a.id as string, a.name as string]));
  const namesOf = (item: CalendarItem) => areaIdsOf(item).flatMap((id) => areaName.get(id) ?? []);

  // Events: one per item key (a multi-day item sits on several days), by start then key.
  const byKey = new Map<string, CalendarItem>();
  for (const day of ctx.windowDays)
    for (const item of [...day.allDay, ...day.timed])
      if (item.kind === "event" && item.ref !== null) byKey.set(item.key, item);
  const bounds = (item: CalendarItem) => {
    const t = item.timing;
    return t.kind === "timed"
      ? { start: Date.parse(t.start), end: Date.parse(t.end) }
      : t.kind === "all_day"
        ? {
            start: Date.parse(localMidnightInstant(t.startDate, zone)),
            end: Date.parse(localMidnightInstant(t.endDate, zone)),
          }
        : { start: 0, end: 0 };
  };
  const sorted = [...byKey.values()].sort(
    (a, b) => bounds(a).start - bounds(b).start || (a.key < b.key ? -1 : 1),
  );
  // Over the cap: past events go first, oldest first, then future ones, latest first.
  const isPast = (item: CalendarItem) => bounds(item).end <= nowMs;
  const past = sorted.filter(isPast);
  const future = sorted.filter((i) => !isPast(i));
  let drop = Math.max(0, sorted.length - MAX_SNAPSHOT_EVENTS);
  const leftOutEvents = drop;
  const keptPast = past.slice(Math.min(drop, past.length));
  drop -= past.length - keptPast.length;
  const kept = [...keptPast, ...future.slice(0, future.length - drop)];

  const refs = new Map<string, SnapshotRef>();
  const events = kept.map((item, i): SnapshotEvent => {
    const id = `e${i + 1}`;
    refs.set(id, { kind: "event", item });
    const t = item.timing;
    const common = {
      id,
      title: item.title,
      areas: namesOf(item),
      from: item.origin?.provider ?? ("orbit" as const),
      past: isPast(item),
    };
    return t.kind === "all_day"
      ? { ...common, start: t.startDate, end: addDays(t.endDate, -1), allDay: true }
      : t.kind === "timed"
        ? {
            ...common,
            start: localWall(t.start, zone),
            end: localWall(t.end, zone),
            allDay: false,
          }
        : { ...common, start: "", end: "", allDay: false };
  });

  // Tasks: by due (none last), then title; over the cap the ones without a due go first.
  const dueOf = (t: Task): LocalDate | null =>
    t.due === null
      ? null
      : t.due.kind === "date"
        ? t.due.date
        : (localDateAt(Date.parse(t.due.at), zone) as LocalDate);
  const open = ctx.tasks
    .map((task) => ({ task, due: dueOf(task) }))
    .sort(
      (a, b) =>
        (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
        a.task.title.localeCompare(b.task.title),
    );
  const dropOrder = [
    ...open
      .filter((t) => t.due === null)
      .sort((a, b) => b.task.createdAt.localeCompare(a.task.createdAt)),
    ...open.filter((t) => t.due !== null).reverse(),
  ];
  const leftOutTasks = Math.max(0, open.length - MAX_SNAPSHOT_TASKS);
  const dropped = new Set(dropOrder.slice(0, leftOutTasks));
  const tasks = open
    .filter((t) => !dropped.has(t))
    .map(({ task, due }, i): SnapshotTask => {
      const id = `t${i + 1}`;
      refs.set(id, { kind: "task", task });
      const area = taskAreaId(task, null, ctx.areas);
      return {
        id,
        title: task.title,
        due,
        minutes: task.estimateMinutes,
        area: (area && areaName.get(area)) ?? null,
        scheduled: task.block !== null,
      };
    });

  // Basics: placed, unskipped meals, walks and sleep, once each.
  const basics = new Map<string, SnapshotBasic>();
  ctx.windowDays.forEach((day, i) => {
    const around = { prev: ctx.windowDays[i - 1], next: ctx.windowDays[i + 1] };
    for (const b of basicsOfDay(day, ctx.basics, zone, now, around)) {
      if (
        b.kind === "walk" ||
        b.kind === "sleep" ||
        (b.kind === "meal" && "start" in b && !b.skipped)
      )
        basics.set(b.key, {
          kind: b.kind,
          name: b.kind === "meal" ? b.name : null,
          start: localWall(b.start, zone),
          end: localWall(b.end, zone),
        });
    }
  });

  // Habits' count this week: this week's events that match, until now (check-offs aren't in the
  // context; a week the Me goals call met counts as its target).
  const habits = ctx.me.goals.map(({ habit, squares }) => {
    const perWeek =
      habit.cadence.kind === "per_week" ? habit.cadence.times : Math.ceil(7 / habit.cadence.days);
    const done = new Set<string>();
    for (const day of ctx.windowDays)
      for (const item of day.timed)
        if (
          item.kind === "event" &&
          item.timing.kind === "timed" &&
          day.date >= from &&
          day.date < addDays(from, 7) &&
          Date.parse(item.timing.end) <= nowMs &&
          habitMatches(habit, {
            ...item,
            date: day.date,
            start: item.timing.start,
            end: item.timing.end,
          })
        )
          done.add(item.key);
    return {
      name: habit.title as string,
      perWeek,
      doneThisWeek: squares.at(-1) === true ? Math.max(done.size, perWeek) : done.size,
    };
  });

  const { routine } = ctx.basics;
  const nowMinute = Math.floor((nowMs + zoneOffsetMs(nowMs, zone)) / 60_000) % 1440;
  const snapshot: AskSnapshot = {
    now: {
      date: today,
      weekday: WEEKDAYS[new Date(Date.parse(today)).getUTCDay()]!,
      time: hhmm(nowMinute),
      zone,
      clock: ctx.timeFormat,
      weekStartsOn: ctx.weekStartsOn,
    },
    window: { from, to },
    areas: ctx.areas.filter((a) => a.archivedAt === null).map((a) => a.name as string),
    events,
    basics: [...basics.values()],
    tasks,
    routine: {
      up: hhmm(routine.up),
      bed: hhmm(routine.bed),
      meals: {
        breakfast: hhmm(routine.meals.breakfast),
        lunch: hhmm(routine.meals.lunch),
        dinner: hhmm(routine.meals.dinner),
      },
      noHeavyWorkAfter: hhmm(heavyAfterMinute(routine)),
    },
    habits,
    hours: ctx.me.bars.map((b) => ({
      area: b.name,
      thisWeek: hours(b.thisWeek),
      usualWeek: hours(b.average),
    })),
    free: freeStretches(ctx, { days: WINDOW_DAYS_AHEAD + 1, minMinutes: 15 }).map((s) => ({
      start: localWall(s.start, zone),
      end: localWall(s.end, zone),
    })),
    leftOut: { events: leftOutEvents, tasks: leftOutTasks },
  };
  return { snapshot, refs };
}
