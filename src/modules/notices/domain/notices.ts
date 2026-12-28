import type { Basic, Place, Routine } from "@/modules/basics/domain";
import {
  heavyAfterMinute,
  mealWindow,
  sleptText,
  wallMinutes,
  type RoutineSuggestion,
  type SleepBasic,
} from "@/modules/basics/domain";
import { addDays, minuteOfDay, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { LifeArea } from "@/modules/life-areas/domain/life-area";
import {
  localDateAt,
  localMidnightInstant,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

export type NoticeFix =
  | { kind: "end_event"; itemKey: string; end: Instant; logKind: "meal_fix" | "end_late" }
  | { kind: "add_snack"; start: Instant; logKind: "snack" | "meal_fix" }
  /** "Make it usual": answered through the routine use case, which logs it. */
  | { kind: "routine"; meal: RoutineSuggestion["meal"]; minute: number };

export type Notice = {
  /** `<kind>:<basic key or item key>`; never a title. */
  id: string;
  title: string;
  body: string;
  fix: { label: string; action: NoticeFix } | null;
  areaId: LifeAreaId | null;
};

const MEAL_MINUTES = 30;
const SNACK_MINUTES = 15;
const GRID = 15;
const LONG_ITEM = 90;
const MAX_EARLIER = 30;
const WALK_LOOKAHEAD_MS = 60 * 60_000;
const SLEEP_WARN_FROM = 18 * 60;
const EARLY_BED = 45;
const HEAVY_KINDS = new Set(["academics", "career", "projects"]);

type Meal = Extract<Basic, { kind: "meal"; start: Instant }>;
type Walk = Extract<Basic, { kind: "walk" }>;
type Span = { item: CalendarItem; from: number; to: number };

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Rules for the "From Orbit" notices on one day. Pure: `now` and `clock` come in. */
export function noticesFor(input: {
  date: LocalDate;
  zone: TimeZoneId;
  now: Instant;
  items: readonly CalendarItem[];
  basics: readonly Basic[];
  /**
   * The next two days' basics. A night placed after midnight shows only on the day it ends, so
   * tonight's night, and tomorrow's from 6pm, are read from here too.
   */
  ahead?: readonly Basic[];
  routine: Routine;
  places: readonly Place[];
  areas: readonly LifeArea[];
  dismissed: readonly string[];
  /** "Orbit noticed" suggestions not yet answered; shown on today only. */
  routineSuggestions?: readonly RoutineSuggestion[];
  clock: (at: Instant) => string;
}): Notice[] {
  const { date, zone, now, routine, clock } = input;
  if (date < localDateAt(Date.parse(now), zone)) return [];

  const nowMs = Date.parse(now);
  const nowMin = minuteOfDay(now, date, zone);
  const at = (minute: number) => wallTimeToInstant(date, minute, zone);
  const dayStart = Date.parse(localMidnightInstant(date, zone));
  const dayEnd = Date.parse(localMidnightInstant(addDays(date, 1), zone));
  const minutes = (instant: Instant) => minuteOfDay(instant, date, zone);

  const spans: Span[] = input.items
    .flatMap((item): Span[] =>
      item.busy &&
      item.timing.kind === "timed" &&
      Date.parse(item.timing.start) < dayEnd &&
      Date.parse(item.timing.end) > dayStart
        ? [{ item, from: minutes(item.timing.start), to: minutes(item.timing.end) }]
        : [],
    )
    .sort((a, b) => a.from - b.from);
  const meals = input.basics.filter((b): b is Meal => b.kind === "meal" && "start" in b);
  const walks = input.basics.filter((b): b is Walk => b.kind === "walk");
  const taken = [
    ...spans,
    ...meals.filter((m) => !m.skipped).map((m) => ({ from: minutes(m.start), to: minutes(m.end) })),
    ...walks.map((w) => ({ from: minutes(w.start), to: minutes(w.end) })),
    // Nothing is offered on top of a night's sleep (its piece on this date).
    ...input.basics.flatMap((b) =>
      b.kind === "sleep" ? [{ from: minutes(b.start), to: minutes(b.end) }] : [],
    ),
  ];
  const free = (from: number, length: number, busy: readonly { from: number; to: number }[]) =>
    !busy.some((b) => from < b.to && b.from < from + length);
  const orbitOwned = (item: CalendarItem) => item.origin === null && item.kind === "event";

  /** The latest free 15 minutes that end by `limit` and start after now. */
  const snackBefore = (limit: number): Instant | null => {
    for (let m = Math.floor((limit - SNACK_MINUTES) / GRID) * GRID; m > nowMin; m -= GRID) {
      if (free(m, SNACK_MINUTES, taken)) return at(m);
    }
    return null;
  };
  const nextLong = spans.find((s) => s.to - s.from >= LONG_ITEM && s.from > nowMin);
  const snackFix = (logKind: "snack" | "meal_fix") => {
    const start = nextLong ? snackBefore(nextLong.from) : null;
    return start === null
      ? null
      : {
          label: `Add a snack at ${clock(start)}`,
          action: { kind: "add_snack", start, logKind } as const,
        };
  };

  /** Ending an Orbit item up to 30 minutes earlier, to open a meal slot inside the window. */
  const endEarlierFix = (name: Meal["name"]) => {
    const window = mealWindow(routine, name);
    for (let shift = GRID; shift <= MAX_EARLIER; shift += GRID) {
      for (const span of spans) {
        const end = span.to - shift;
        if (!orbitOwned(span.item) || span.to < window.from || span.to >= window.to) continue;
        if (end <= span.from || Date.parse(at(end)) < nowMs) continue;
        const rest = [...taken.filter((t) => t !== span), { from: span.from, to: end }];
        for (
          let m = Math.max(window.from, Math.ceil(end / GRID) * GRID);
          m + MEAL_MINUTES <= window.to;
          m += GRID
        ) {
          if (m <= nowMin || !free(m, MEAL_MINUTES, rest)) continue;
          return {
            label: `End ${span.item.title} at ${clock(at(end))}, eat at ${clock(at(m))}`,
            action: {
              kind: "end_event",
              itemKey: span.item.key,
              end: at(end),
              logKind: "meal_fix",
            } as const,
            areaId: span.item.lifeAreaId,
          };
        }
      }
    }
    return null;
  };

  const out: Notice[] = [];
  const protect = routine.protectMeals;

  for (const meal of input.basics) {
    if (meal.kind !== "meal" || !("missing" in meal) || !protect) continue;
    if (Date.parse(at(mealWindow(routine, meal.name).to)) <= nowMs) continue;
    const found = endEarlierFix(meal.name);
    const fix = found ?? snackFix("meal_fix");
    out.push({
      id: `no_time:${meal.key}`,
      title: `There's no time for ${meal.name} today`,
      body: "",
      fix: fix && { label: fix.label, action: fix.action },
      areaId: found?.areaId ?? null,
    });
  }

  // Spec §4: notices skip past basics. `now` decides, not the plan's `past` flag.
  const over = (meal: Meal) => Date.parse(meal.end) <= nowMs;

  for (const meal of meals) {
    if (!protect || meal.skipped || meal.pinned || over(meal) || !(meal.moved || meal.late))
      continue;
    const covering = spans.find((s) => s.from <= meal.usual && meal.usual < s.to);
    const walk = walks.find((w) => {
      const start = Date.parse(w.start);
      return start >= nowMs && start <= nowMs + WALK_LOOKAHEAD_MS;
    });
    const body = [
      covering && `${covering.item.title} runs through ${clock(at(meal.usual))}.`,
      walk &&
        `Leave ${clock(walk.start)}, ${walk.estimated ? "about " : ""}${walk.minutes} min${walk.estimated ? "" : " walk"}.`,
    ]
      .filter(Boolean)
      .join(" ");
    out.push({
      id: `moved:${meal.key}`,
      title: `${capital(meal.name)} moved to ${clock(meal.start)}`,
      body,
      fix: null,
      areaId: null,
    });
  }

  for (const meal of meals) {
    if (!protect || !meal.skipped || !nextLong) continue;
    out.push({
      id: `skipped:${meal.key}`,
      title: `You skipped ${meal.name}`,
      body: "",
      fix: snackFix("snack"),
      areaId: null,
    });
  }

  for (const walk of walks) {
    const target =
      walk.before === null ? undefined : input.items.find((i) => i.key === walk.before);
    if (!walk.tight || Date.parse(walk.start) <= nowMs || !target || target.timing.kind !== "timed")
      continue;
    const place = input.places.find((p) => p.id === walk.to);
    out.push({
      id: `late:${walk.before}`,
      title: `You'd be late to ${target.title}`,
      body: `The walk to ${place?.name ?? "there"} takes ${walk.minutes} minutes, and ${target.title} starts at ${clock(target.timing.start)}.`,
      fix: null,
      areaId: null,
    });
  }

  const heavyAfter = heavyAfterMinute(routine);
  const cutoff = at(heavyAfter);
  for (const span of spans) {
    const { item } = span;
    const kind = input.areas.find((a) => a.id === item.lifeAreaId)?.kind;
    if (item.kind !== "event" || !kind || !HEAVY_KINDS.has(kind) || span.to <= heavyAfter) continue;
    const canEnd = orbitOwned(item) && Date.parse(cutoff) > nowMs && span.from < heavyAfter;
    out.push({
      id: `runs_late:${item.key}`,
      title: `${item.title} runs past ${clock(cutoff)}`,
      body: "",
      fix: canEnd
        ? {
            label: `End it at ${clock(cutoff)}`,
            action: { kind: "end_event", itemKey: item.key, end: cutoff, logKind: "end_late" },
          }
        : null,
      areaId: item.lifeAreaId,
    });
  }

  // Sleep: tonight's night all day, and tomorrow's from 6pm. Titles stay in the text, never an id.
  const isToday = date === localDateAt(nowMs, zone);
  const sleeps = new Map<string, SleepBasic>();
  for (const b of [...input.basics, ...(input.ahead ?? [])]) {
    if (b.kind === "sleep") sleeps.set(b.key, b);
  }
  const nights = [...sleeps.values()].filter(
    (n) =>
      n.night === date || (isToday && nowMin >= SLEEP_WARN_FROM && n.night === addDays(date, 1)),
  );
  for (const night of nights) {
    if (night.pinned || Date.parse(night.end) <= nowMs) continue;
    const weekday = (d: LocalDate) =>
      new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(Date.parse(d));
    if (night.short) {
      const clauses = [
        night.after && night.afterAt && `${night.after} ends at ${clock(night.afterAt)}`,
        night.before && night.beforeAt && `${night.before} starts at ${clock(night.beforeAt)}`,
      ]
        .filter(Boolean)
        .join(" and ");
      out.push({
        id: `sleep-short:${night.night}`,
        title: `${weekday(night.night)} night: ${sleptText(night)} of sleep.`,
        body: clauses ? `${clauses}.` : "",
        fix: null,
        areaId: null,
      });
    }
    // Wall-clock, so a DST night is not "earlier".
    const bed = wallMinutes(night.start, night.night, zone);
    if (night.usual.bed - bed >= EARLY_BED) {
      out.push({
        id: `sleep-early:${night.night}`,
        title: `Early start ${weekday(addDays(night.night, 1))}: aim for bed at ${clock(night.start)}.`,
        body: "",
        fix: null,
        areaId: null,
      });
    }
  }

  if (isToday) {
    for (const s of input.routineSuggestions ?? []) {
      out.push({
        id: s.id,
        title: `You eat ${s.meal} around ${clock(at(s.minute))}. Make that your usual?`,
        body: "",
        fix: {
          label: "Make it usual",
          action: { kind: "routine", meal: s.meal, minute: s.minute },
        },
        areaId: null,
      });
    }
  }

  return out.filter((n) => !input.dismissed.includes(n.id));
}
