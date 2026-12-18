import { addDays, minuteOfDay, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import {
  canonicalInstant,
  localMidnightInstant,
  type Instant,
  type LocalDate,
  type PlaceId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { BasicOverride, SleepOverride } from "./override";
import { placeOf, type Place } from "./place";
import { mealWindow, type MealName, type Routine } from "./routine";
import { planNight, type SleepBasic } from "./sleep";
import { walkBetween, type PlaceWalk } from "./walk";

export type Basic =
  | {
      kind: "meal";
      key: string;
      name: MealName;
      start: Instant;
      end: Instant;
      usual: number;
      moved: boolean;
      late: { after: string } | null;
      skipped: boolean;
      pinned: boolean;
      past: boolean;
    }
  | { kind: "meal"; key: string; name: MealName; missing: true }
  | {
      kind: "walk";
      key: string;
      from: PlaceId;
      to: PlaceId;
      start: Instant;
      end: Instant;
      minutes: number;
      estimated: boolean;
      before: string | null;
      tight: boolean;
      past: boolean;
    }
  | SleepBasic
  | { kind: "wind"; key: string; start: Instant; end: Instant };

type Walk = Extract<Basic, { kind: "walk" }>;

const MEALS: readonly MealName[] = ["breakfast", "lunch", "dinner"];
const MEAL_MINUTES = 30;
const GRID = 15;
const MOVED_AT = 45;
const WIND_MINUTES = 60;
const DAY_MINUTES = 1440;
const MINUTE_MS = 60_000;

/** The day's busy timed items, by start, with their wall minutes on `date`. */
function busyOn(items: readonly CalendarItem[], date: LocalDate, zone: TimeZoneId) {
  const dayStart = Date.parse(localMidnightInstant(date, zone));
  const dayEnd = Date.parse(localMidnightInstant(addDays(date, 1), zone));
  return items
    .flatMap((item) =>
      item.busy && item.timing.kind === "timed"
        ? [
            {
              item,
              start: Date.parse(item.timing.start),
              end: Date.parse(item.timing.end),
              from: minuteOfDay(item.timing.start, date, zone),
              to: minuteOfDay(item.timing.end, date, zone),
            },
          ]
        : [],
    )
    .filter((i) => i.start < dayEnd && i.end > dayStart)
    .sort((a, b) => a.start - b.start);
}

/** The day's walks: follow the student from place to place; clipped to `date` unless `clip` is off. */
function planWalks(
  date: LocalDate,
  zone: TimeZoneId,
  calendar: readonly CalendarItem[],
  places: readonly Place[],
  placeWalks: readonly PlaceWalk[],
  now: Instant,
  clip = true,
): Walk[] {
  const dayStart = Date.parse(localMidnightInstant(date, zone));
  const dayEnd = Date.parse(localMidnightInstant(addDays(date, 1), zone));
  const nowMs = Date.parse(now);
  const items = busyOn(calendar, date, zone);
  const home = places.find((p) => p.isHome)?.id ?? null;
  const walks: Walk[] = [];
  const addWalk = (
    from: PlaceId,
    to: PlaceId,
    start: number,
    before: string | null,
    prevEnd: number,
  ) => {
    const { minutes, source } = walkBetween(from, to, placeWalks);
    const [walkStart, walkEnd] =
      before === null ? [start, start + minutes * MINUTE_MS] : [start - minutes * MINUTE_MS, start];
    const [clippedStart, end] = [Math.max(walkStart, dayStart), Math.min(walkEnd, dayEnd)];
    // Wholly outside the day: an item from 00:00 sharp, or a walk home from 24:00. Unclipped (for
    // the nights), a walk home from 24:00 stays: the next day doesn't see the item it follows.
    if (clip ? end <= clippedStart : walkEnd <= dayStart || walkStart > dayEnd) return;
    walks.push({
      kind: "walk",
      key: `${date}:walk:${walks.length}`,
      from,
      to,
      start: canonicalInstant(clip ? clippedStart : walkStart),
      end: canonicalInstant(clip ? end : walkEnd),
      minutes,
      estimated: source === "estimate",
      before,
      tight: walkStart < prevEnd,
      past: end <= nowMs,
    });
  };
  let at = home;
  let prevEnd = -Infinity;
  for (const { item, start, end } of items) {
    const here = placeOf(item, places)?.id;
    if (here) {
      // An item running at midnight: the student is there; addWalk drops the walk before it.
      if (at !== null && at !== here) addWalk(at, here, start, item.key, prevEnd);
      at = here;
    }
    prevEnd = Math.max(prevEnd, end);
  }
  // The walk home belongs to the day the last item ends; addWalk drops it if that's 24:00 or later.
  if (home !== null && at !== null && at !== home) {
    addWalk(at, home, prevEnd, null, prevEnd);
  }

  return walks;
}

/**
 * Meals, walks, sleep and wind-down around one local day's calendar. Works in wall-clock minutes of
 * `date` in `zone` and converts to instants at the edge. `nearby` holds the timed items of the day
 * before and after, for the nights. `now` only sets `past`.
 */
export function planBasics(input: {
  date: LocalDate;
  zone: TimeZoneId;
  items: readonly CalendarItem[];
  nearby: readonly CalendarItem[];
  routine: Routine;
  places: readonly Place[];
  walks: readonly PlaceWalk[];
  overrides: readonly BasicOverride[];
  sleepOverrides: readonly SleepOverride[];
  now: Instant;
}): Basic[] {
  const { date, zone, routine } = input;
  const dayStart = Date.parse(localMidnightInstant(date, zone));
  const dayEnd = Date.parse(localMidnightInstant(addDays(date, 1), zone));
  const nowMs = Date.parse(input.now);
  const wallOf = (ms: number) => minuteOfDay(canonicalInstant(ms), date, zone);

  const items = busyOn(input.items, date, zone);
  const walks = planWalks(date, zone, input.items, input.places, input.walks, input.now);

  // Last night and tonight, around the items and walks of the days they touch.
  const around = [...input.items, ...input.nearby];
  const [yesterday, tomorrow] = [addDays(date, -1), addDays(date, 1)];
  // Unclipped, so a walk home across midnight keeps its minutes after it.
  const nightWalks = [yesterday, date, tomorrow].flatMap((d) =>
    planWalks(d, zone, around, input.places, input.walks, input.now, false),
  );
  const [lastNight, tonight] = [yesterday, date].map((night) =>
    planNight({
      night,
      zone,
      items: around,
      walks: nightWalks,
      routine,
      override: input.sleepOverrides.find((o) => o.night === night) ?? null,
      now: input.now,
    }),
  );
  const placedNights = [lastNight, tonight].filter((n): n is SleepBasic => n !== null);
  const nights = placedNights.filter(
    (n) => Date.parse(n.start) < dayEnd && Date.parse(n.end) > dayStart,
  );
  // Wind-down: the hour before each placed bed, on this day (bed 00:00 winds down tonight).
  const winds = placedNights.flatMap((n): Extract<Basic, { kind: "wind" }>[] => {
    const bed = Date.parse(n.start);
    const [from, to] = [Math.max(bed - WIND_MINUTES * MINUTE_MS, dayStart), Math.min(bed, dayEnd)];
    return from < to
      ? [
          {
            kind: "wind",
            key: `${n.night}:wind`,
            start: canonicalInstant(from),
            end: canonicalInstant(to),
          },
        ]
      : [];
  });

  // Meals: pinned ones first, then each nearest its usual time in what's left.
  const busy = [
    ...items,
    ...[...walks, ...nights, ...winds].map((b) => ({
      from: wallOf(Date.parse(b.start)),
      to: wallOf(Date.parse(b.end)),
    })),
  ];
  const overrideOf = (name: MealName) =>
    input.overrides.find((o) => o.date === date && o.meal === name);
  const placed = new Map<MealName, Basic>();
  const place = (
    name: MealName,
    minute: number,
    late: { after: string } | null,
    pinned: boolean,
  ) => {
    const start = wallTimeToInstant(date, minute, zone);
    const endMs = Date.parse(start) + MEAL_MINUTES * MINUTE_MS;
    const usual = routine.meals[name];
    busy.push({ from: minute, to: minute + MEAL_MINUTES });
    placed.set(name, {
      kind: "meal",
      key: `${date}:${name}`,
      name,
      start,
      end: canonicalInstant(endMs),
      usual,
      moved: Math.abs(minute - usual) >= MOVED_AT,
      late,
      skipped: overrideOf(name)?.skipped ?? false,
      pinned,
      past: endMs <= nowMs,
    });
  };
  // Free starts on the grid in [from, to - 30], skipping wall minutes lost to spring-forward.
  const starts = (from: number, to: number) => {
    const found: number[] = [];
    for (let m = Math.ceil(from / GRID) * GRID; m + MEAL_MINUTES <= to; m += GRID) {
      // Defensive: no real zone's spring-forward gap falls inside a meal window.
      const exists = wallOf(Date.parse(wallTimeToInstant(date, m, zone))) === m;
      if (exists && !busy.some((s) => m < s.to && s.from < m + MEAL_MINUTES)) found.push(m);
    }
    return found;
  };

  for (const name of MEALS) {
    const moved = overrideOf(name)?.movedMinute;
    if (moved !== null && moved !== undefined) place(name, moved, null, true);
  }
  // A late dinner ends by tonight's wind-down, or midnight.
  const windFrom = tonight
    ? wallOf(Date.parse(tonight.start) - WIND_MINUTES * MINUTE_MS)
    : DAY_MINUTES;
  for (const name of MEALS) {
    if (placed.has(name)) continue;
    const window = mealWindow(routine, name);
    const usual = routine.meals[name];
    const nearest = starts(window.from, window.to).sort(
      // On a tie the later slot wins: after the class, not squeezed before it.
      (a, b) => Math.abs(a - usual) - Math.abs(b - usual) || b - a,
    )[0];
    const late =
      name === "dinner" && nearest === undefined ? starts(window.to, windFrom)[0] : undefined;
    if (nearest !== undefined) place(name, nearest, null, false);
    else if (late !== undefined) {
      const pusher = items
        .filter((i) => i.to <= late)
        .reduce<(typeof items)[number] | null>((a, i) => (a && a.to >= i.to ? a : i), null);
      place(name, late, pusher && { after: pusher.item.title }, false);
    } else placed.set(name, { kind: "meal", key: `${date}:${name}`, name, missing: true });
  }

  return [...MEALS.map((name) => placed.get(name)!), ...walks, ...nights, ...winds];
}
