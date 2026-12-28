import {
  basicsOfDay,
  type BasicOverride,
  type OffRanges,
  type Routine,
  type SleepBasic,
  type SleepOverride,
} from "@/modules/basics/domain";
import {
  addDays,
  countsTowardDay,
  offAreas,
  type CalendarDay,
  type CalendarItem,
} from "@/modules/events/domain";
import { cadenceText, type Habit, type HabitCheckoff } from "@/modules/habits/domain";
import type { ChecklistItem, LifeArea, Person } from "@/modules/life-areas/domain";
import { assignSlots } from "@/modules/planning/domain";
import {
  localDateAt,
  localMidnightInstant,
  type Instant,
  type InstantRange,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { taskAreaId, type Task } from "@/modules/tasks/domain";
import {
  habitMatches,
  habitOccurrences,
  habitSlipping,
  habitSquares,
  habitStreak,
  typicalMinutes,
} from "./habits";
import { firstHistoryWeek, patternsFor, type LogEntry } from "./patterns";
import { personLastSeen, personOverdue, personPlanned } from "./people";
import { meLead, statusLine } from "./status";
import {
  bucketMinutes,
  bucketOfInstant,
  daysBetween,
  weeklyMinutes,
  weeklyMinutesSoFar,
  type Bucket,
  type Share,
  type Span,
  type Week,
} from "./time";
import { trackSuggestion } from "./track";

const DAY_MS = 86_400_000;

/** Each night of the last 4 weeks, placed as the calendar and the user's changes had it. */
function pastNights(h: History): SleepBasic[] {
  const from = addDays(h.today, -27);
  const ctx = {
    routine: h.routine,
    places: [],
    walks: [],
    overrides: [],
    sleepOverrides: h.sleepOverrides,
  };
  const byDate = new Map(h.days.map((d) => [d.date, d]));
  // A night placed after midnight shows only on the next day, so read every day and keep each once.
  const nights = new Map<string, SleepBasic>();
  for (const day of h.days) {
    const basics = basicsOfDay(day, ctx, h.zone, h.now, {
      prev: byDate.get(addDays(day.date, -1)),
      next: byDate.get(addDays(day.date, 1)),
    });
    for (const b of basics) if (b.kind === "sleep") nights.set(b.key, b);
  }
  return [...nights.values()].filter((n) => n.night >= from && n.night < h.today);
}

/** Everything Areas, Slipping and Me read, loaded once per page view. */
export type History = {
  zone: TimeZoneId;
  weekStartsOn: "monday" | "sunday";
  now: Instant;
  today: LocalDate;
  weeks: Week[];
  /** Window start → now; a span in progress ends at now. */
  past: Span[];
  /** Starting now → +7 days. */
  upcoming: Span[];
  /** Window start → today + 14 days. */
  days: CalendarDay[];
  /** Every area, archived ones included. */
  areas: LifeArea[];
  habits: Habit[];
  checkoffs: HabitCheckoff[];
  people: Person[];
  checklist: ChecklistItem[];
  /** Tasks completed since the window's start. */
  completed: Task[];
  open: Task[];
  routine: Routine;
  overrides: BasicOverride[];
  /** Sleep nights the user set, from the window start (one day earlier for the first morning). */
  sleepOverrides: SleepOverride[];
  log: LogEntry[];
  hidden: Set<string>;
  /** What a slot must not land on: busy events, meals and walks. */
  busy: InstantRange[];
  /** Where no slot goes: the routine's off hours (`offRanges`). */
  off: OffRanges;
};

export type AreaNote =
  /** `never`: a habit with no occurrence in the window (days count from its start or creation). */
  | { kind: "slipping"; title: string; days: number; never: boolean }
  | { kind: "next"; title: string; item: CalendarItem }
  | null;

type Slip =
  | { kind: "habit"; habit: Habit; days: number; never: boolean }
  | { kind: "person"; person: Person; days: number; never: boolean };
type Minutes = Map<LifeAreaId | null, number>[];

const bySortOrder = (a: { sortOrder: number }, b: { sortOrder: number }) =>
  a.sortOrder - b.sortOrder;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const thisWeekOf = (weekly: Minutes, id: LifeAreaId | null) => weekly.at(-1)!.get(id) ?? 0;
/** Mean of the 6 weeks before this one, each counted to the same weekday and time as now. */
const averageOf = (weekly: Minutes, id: LifeAreaId | null) =>
  sum(weekly.slice(-7, -1).map((w) => w.get(id) ?? 0)) / 6;
const areaOf = (s: Slip) => (s.kind === "habit" ? s.habit.lifeAreaId : s.person.lifeAreaId);
const soonest = (spans: Span[]) =>
  spans.length ? spans.reduce((a, b) => (b.start < a.start ? b : a)) : null;

/** Habits and people of unarchived areas, and minutes per area for each history week. */
function live(h: History, share: Share = "full") {
  const ids = new Set(h.areas.filter((a) => a.archivedAt === null).map((a) => a.id));
  return {
    ids,
    habits: h.habits.filter((x) => ids.has(x.lifeAreaId)),
    people: h.people.filter((p) => ids.has(p.lifeAreaId)),
    weekly: weeklyMinutes(h.past, h.weeks, h.now, share),
    soFar: weeklyMinutesSoFar(h.past, h.weeks, h.now, h.zone, share),
  };
}

const occurrencesOf = (h: History, habit: Habit) => habitOccurrences(habit, h.past, h.checkoffs);

/** Slipping active habits and overdue, unplanned people, most overdue first. */
function slips(h: History, habits: readonly Habit[], people: readonly Person[]): Slip[] {
  const windowStart = h.weeks[0]!.start;
  const fromHabits = habits.flatMap((habit): Slip[] => {
    if (!habit.active) return [];
    const s = habitSlipping(
      habit,
      occurrencesOf(h, habit),
      h.upcoming,
      h.today,
      windowStart,
      h.zone,
    );
    return s ? [{ kind: "habit", habit, ...s }] : [];
  });
  const fromPeople = people.flatMap((person): Slip[] => {
    if (personPlanned(person, h.upcoming)) return [];
    const s = personOverdue(person, personLastSeen(person, h.past), h.today, h.zone);
    return s ? [{ kind: "person", person, ...s }] : [];
  });
  return [...fromHabits, ...fromPeople].sort((a, b) => b.days - a.days);
}

/**
 * The area's events and due items from now, soonest first: Canvas dues from the calendar, and open
 * Orbit tasks with a due date not already shown through their block. Today's all-day events and
 * date-only dues count; a date-only due sorts at the end of its day.
 */
function comingUp(h: History, areaId: LifeAreaId, limit: number): CalendarItem[] {
  const nowMs = Date.parse(h.now);
  const midnight = (date: LocalDate) => Date.parse(localMidnightInstant(date, h.zone));
  const startOf = ({ timing: t }: CalendarItem): number | null => {
    if (t.kind === "timed") return Date.parse(t.start) >= nowMs ? Date.parse(t.start) : null;
    if (t.kind === "all_day") return t.startDate >= h.today ? midnight(t.startDate) : null;
    if (t.at !== null) return Date.parse(t.at) >= nowMs ? Date.parse(t.at) : null;
    return t.date >= h.today ? midnight(addDays(t.date, 1)) - 1 : null;
  };
  const horizon = addDays(h.today, 15);
  const found = new Map<string, { at: number; item: CalendarItem }>();
  for (const day of h.days) {
    for (const item of [...day.allDay, ...day.timed, ...day.due]) {
      if (found.has(item.key) || ![item.lifeAreaId, item.alsoLifeAreaId].includes(areaId)) continue;
      const at = startOf(item);
      if (at !== null) found.set(item.key, { at, item });
    }
  }
  const shown = new Set([...found.values()].map((f) => f.item.task?.id));
  for (const task of h.open) {
    const { due } = task;
    if (task.source !== "orbit" || due === null || shown.has(task.id)) continue;
    if (taskAreaId(task, null, h.areas) !== areaId) continue;
    const at = due.kind === "instant" ? due.at : null;
    const date = (
      due.kind === "instant" ? localDateAt(Date.parse(due.at), h.zone) : due.date
    ) as LocalDate;
    if (date > horizon) continue;
    const item: CalendarItem = {
      key: `task:${task.id}`,
      kind: "due",
      title: task.title,
      timing: { kind: "due", at, date },
      lifeAreaId: areaId,
      origin: null,
      sourceColor: null,
      location: null,
      notes: null,
      meetingLink: null,
      busy: false,
      ref: null,
      repeat: null,
      rule: null,
      firstOfSeries: false,
      alsoLifeAreaId: null,
      areaGuess: null,
      overdue: false,
      task: { id: task.id, done: false, blockStart: task.block?.start ?? null, missed: false },
    };
    const start = startOf(item);
    if (start !== null) found.set(item.key, { at: start, item });
  }
  return [...found.values()]
    .sort((a, b) => a.at - b.at)
    .slice(0, limit)
    .map((f) => f.item);
}

/** The most overdue slipping habit or person, else the next upcoming item, else null. */
function noteFor(h: History, all: readonly Slip[], areaId: LifeAreaId): AreaNote {
  const slip = all.find((s) => areaOf(s) === areaId);
  if (slip) {
    return slip.kind === "habit"
      ? { kind: "slipping", title: slip.habit.title, days: slip.days, never: slip.never }
      : { kind: "slipping", title: slip.person.name, days: slip.days, never: slip.never };
  }
  const [next] = comingUp(h, areaId, 1);
  return next ? { kind: "next", title: next.title, item: next } : null;
}

export function areaList(h: History): Array<{ area: LifeArea; thisWeek: number; note: AreaNote }> {
  const { habits, people, weekly } = live(h);
  const all = slips(h, habits, people);
  return h.areas
    .filter((a) => a.archivedAt === null)
    .sort(bySortOrder)
    .map((area) => ({
      area,
      thisWeek: thisWeekOf(weekly, area.id),
      note: noteFor(h, all, area.id),
    }));
}

function personMeta(person: Person, lastSeen: LocalDate | null, today: LocalDate): string {
  const every = person.everyDays === 1 ? "Every day." : `Every ${person.everyDays} days.`;
  if (lastSeen === null) return every;
  const days = daysBetween(lastSeen, today);
  if (days <= 0) return `${every} Last seen today.`;
  return `${every} Last seen ${days} ${days === 1 ? "day" : "days"} ago.`;
}

/** One area's page; null when the user has no such area. */
export function areaDetail(h: History, areaId: LifeAreaId) {
  const area = h.areas.find((a) => a.id === areaId);
  if (!area) return null;
  const { habits, people, weekly, soFar } = live(h);
  const all = slips(h, habits, people);
  const thisWeek = thisWeekOf(weekly, areaId);
  const average = averageOf(soFar, areaId);

  const habitRows = habits
    .filter((x) => x.lifeAreaId === areaId)
    .map((habit) => {
      const occurrences = occurrencesOf(h, habit);
      const last = occurrences.at(-1);
      return {
        habit,
        cadence: cadenceText(habit.cadence),
        lastDays: last ? daysBetween(last, h.today) : null,
        planned: soonest(h.upcoming.filter((s) => habitMatches(habit, s))),
        checkedToday: h.checkoffs.some((c) => c.habitId === habit.id && c.date === h.today),
        squares: habitSquares(habit, occurrences, h.weeks),
      };
    });

  // A person reaches the status only when never seen ("No Ana in 20 days."); otherwise just the tile.
  const slip = all.find((s) => areaOf(s) === areaId && (s.kind === "habit" || s.never));
  const slipping = slip && {
    title: slip.kind === "habit" ? slip.habit.title : slip.person.name,
    days: slip.days,
    never: slip.never,
  };
  const steady = habitRows
    .filter((r) => r.habit.active)
    .map((r) => ({ title: r.habit.title, weeks: habitStreak(r.squares) }))
    .reduce<{ title: string; weeks: number } | null>(
      (best, r) => (best === null || r.weeks > best.weeks ? r : best),
      null,
    );

  return {
    area,
    status: statusLine({
      areaName: area.name,
      thisWeek,
      average,
      fullWeeks: weekly.slice(0, -1).map((w) => w.get(areaId) ?? 0),
      slipping: slipping ?? null,
      steady,
    }),
    thisWeek,
    average,
    third: noteFor(h, all, areaId),
    comingUp: comingUp(h, areaId, 4),
    habits: habitRows,
    people: people
      .filter((p) => p.lifeAreaId === areaId)
      .map((person) => ({
        person,
        meta: personMeta(person, personLastSeen(person, h.past), h.today),
        planned: personPlanned(person, h.upcoming),
      })),
    checklist: h.checklist.filter((c) => c.lifeAreaId === areaId).sort(bySortOrder),
    track:
      area.archivedAt === null
        ? trackSuggestion({ areaId, spans: h.past, weeks: h.weeks, habits, hidden: h.hidden })
        : null,
  };
}

/** The block's title: the habit's, or its keyword when the title lacks it, so the block counts. */
function blockTitle(habit: Habit): string {
  const { title, keyword } = habit;
  return keyword === null || title.toLowerCase().includes(keyword.toLowerCase()) ? title : keyword;
}

export type SlippingRow = {
  id: string;
  /** What Plan books: the block's title. */
  title: string;
  /** What the row shows: the habit's title or the person's name. */
  label: string;
  areaId: LifeAreaId;
  days: number;
  minutes: number;
  /** Counts check-offs only: Done today, no Plan. */
  checkoffOnly: boolean;
  /** Counts check-offs (alone or with events): Done today. */
  checkoff: boolean;
  slot: Instant | null;
};

/** Today's Slipping: at most 5, most overdue first, each with the first free slot within 7 days. */
export function slippingRows(
  h: History,
  dismissed: ReadonlySet<string> = new Set(),
): SlippingRow[] {
  const { habits, people } = live(h);
  const rows = slips(h, habits, people)
    .map((s): Omit<SlippingRow, "slot"> =>
      s.kind === "habit"
        ? {
            id: `slip:habit:${s.habit.id}`,
            title: blockTitle(s.habit),
            label: s.habit.title,
            areaId: s.habit.lifeAreaId,
            days: s.days,
            minutes: typicalMinutes(s.habit, h.past),
            checkoffOnly: s.habit.counting === "checkoff",
            checkoff: s.habit.counting !== "events",
          }
        : {
            id: `slip:person:${s.person.id}`,
            title: `See ${s.person.name}`,
            label: s.person.name,
            areaId: s.person.lifeAreaId,
            days: s.days,
            minutes: 60,
            checkoffOnly: false,
            checkoff: false,
          },
    )
    .filter((r) => !dismissed.has(r.id))
    .slice(0, 5);
  const slots = assignSlots(
    rows.filter((r) => !r.checkoffOnly),
    {
      busy: h.busy,
      now: h.now,
      zone: h.zone,
      minutesOf: (r) => r.minutes,
      off: h.off,
    },
  );
  const limit = Date.parse(h.now) + 7 * DAY_MS;
  return rows.map((r) => {
    const slot = slots.get(r) ?? null;
    return { ...r, slot: slot !== null && Date.parse(slot) < limit ? slot : null };
  });
}

/** A counting span keeps only its counting areas: one in an off area gets the whole span. */
function withoutOff<S extends Span>(s: S, off: ReadonlySet<LifeAreaId>): S {
  if (s.alsoLifeAreaId !== null && off.has(s.alsoLifeAreaId)) return { ...s, alsoLifeAreaId: null };
  if (s.lifeAreaId !== null && off.has(s.lifeAreaId) && s.alsoLifeAreaId !== null)
    return { ...s, lifeAreaId: s.alsoLifeAreaId, alsoLifeAreaId: null };
  return s;
}

/** Me: the week's recap, 8-week trends, goals, when things happen and patterns. */
export function meSummary(h: History) {
  const off = offAreas(h.areas);
  // Load consumers see only what counts; habits, people and Slipping keep every span.
  const counting = {
    ...h,
    past: h.past.filter((s) => countsTowardDay(s, off)).map((s) => withoutOff(s, off)),
  };
  const { ids, habits, people, weekly, soFar } = live(counting, "half");
  const areas = [...h.areas].sort(bySortOrder);
  const windowStart = Date.parse(localMidnightInstant(h.weeks[0]!.start, h.zone));
  const nowMs = Date.parse(h.now);
  const completed = h.completed.filter((t) => {
    const done = t.completedAt ? Date.parse(t.completedAt) : NaN;
    return done >= windowStart && done <= nowMs;
  });

  // Archived areas and "No area" show only with hours; so does a live area.
  const bars = [
    ...areas.map((a) => ({
      areaId: a.id as LifeAreaId | null,
      name: a.name,
      color: a.color as string | null,
    })),
    { areaId: null, name: "No area", color: null },
  ]
    .map((b) => ({
      ...b,
      thisWeek: thisWeekOf(weekly, b.areaId),
      average: averageOf(soFar, b.areaId),
    }))
    .filter((b) => b.thisWeek > 0 || b.average > 0);

  const trends = areas
    .map((a) => ({
      areaId: a.id,
      name: a.name,
      color: a.color,
      weekly: weekly.slice(0, -1).map((w) => w.get(a.id) ?? 0),
    }))
    .filter((t) => t.weekly.some((m) => m > 0));

  const goals = habits
    .filter((x) => x.active)
    .map((habit) => {
      const squares = habitSquares(habit, occurrencesOf(h, habit), h.weeks);
      return {
        habit,
        color: areas.find((a) => a.id === habit.lifeAreaId)?.color ?? null,
        cadence: cadenceText(habit.cadence),
        squares,
        streak: habitStreak(squares),
      };
    });

  const byArea = bucketMinutes(counting.past, h.zone, "half");
  const heat: Array<{
    /** Null for the "Tasks checked off" row. */
    areaId: LifeAreaId | null;
    label: string;
    color: string | null;
    buckets: Record<Bucket, number>;
  }> = areas.flatMap((a) => {
    const buckets = byArea.get(a.id);
    return buckets && sum(Object.values(buckets)) > 0
      ? [{ areaId: a.id, label: a.name, color: a.color, buckets }]
      : [];
  });
  if (completed.length) {
    const buckets: Record<Bucket, number> = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    for (const t of completed) buckets[bucketOfInstant(t.completedAt!, h.zone)]++;
    heat.push({ areaId: null, label: "Tasks checked off", color: null, buckets });
  }

  // Minutes of this week in each switched-off area, at full weight, up to now.
  const offWeekly = weeklyMinutes(
    // Every area off, busy or free: an imported "Sleep" is often marked free. Tasks always count.
    h.past.filter((s) => {
      const ids = [s.lifeAreaId, s.alsoLifeAreaId].filter((id) => id !== null);
      return !s.task && ids.length > 0 && ids.every((id) => off.has(id));
    }),
    h.weeks.slice(-1),
    h.now,
  )[0]!;
  const notCounted = areas
    .filter((a) => off.has(a.id) && (offWeekly.get(a.id) ?? 0) > 0)
    .map((a) => ({ name: a.name, minutes: offWeekly.get(a.id)! }));

  const input = {
    zone: h.zone,
    today: h.today,
    now: h.now,
    weeks: h.weeks,
    spans: h.past,
    counting: counting.past,
    areas: areas.filter((a) => ids.has(a.id)),
    completed,
    people,
    routine: h.routine,
    overrides: h.overrides,
    nights: pastNights(h),
    log: h.log,
  };
  return {
    lead: meLead(bars.filter((b) => b.areaId !== null && ids.has(b.areaId))),
    bars,
    trends,
    goals,
    heat,
    notCounted,
    patterns: patternsFor(input),
    enoughHistory: firstHistoryWeek(input) !== null,
  };
}

export type AreaListItem = ReturnType<typeof areaList>[number];
export type AreaDetail = NonNullable<ReturnType<typeof areaDetail>>;
export type MeSummary = ReturnType<typeof meSummary>;
