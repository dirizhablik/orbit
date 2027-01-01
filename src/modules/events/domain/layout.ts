import {
  localMidnightInstant,
  utcMs,
  zoneOffsetMs,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { CalendarDay, CalendarItem } from "./calendar";
import { countsTowardDay } from "./counts";

export const OPEN_MINUTES = 120;
/** A day is heavy when its counted minutes reach this share of the awake day. */
const HEAVY_SHARE = 0.6;

const MINUTE = 60_000;
const DAY_MINUTES = 1440;

/** Wall-clock minutes since local midnight of `date` in `zone`, clamped to [0, 1440]. */
export function minuteOfDay(at: Instant, date: LocalDate, zone: TimeZoneId): number {
  const ms = Date.parse(at);
  const [y = NaN, m = NaN, d = NaN] = date.split("-").map(Number);
  const wall = ms + zoneOffsetMs(ms, zone);
  const minutes = Math.floor((wall - utcMs(y, m, d, 0, 0, 0)) / MINUTE);
  return Math.min(DAY_MINUTES, Math.max(0, minutes));
}

/**
 * The hour (floor, in minutes) of the earliest of `wake` (the wall minute the views want shown
 * first, from the user's sleep) and each day's first timed start across `days`.
 */
export function timelineStart(
  days: readonly CalendarDay[],
  zone: TimeZoneId,
  wake: number,
): number {
  let start = wake;
  for (const day of days) {
    for (const item of day.timed) {
      if (item.timing.kind !== "timed") continue;
      start = Math.min(start, minuteOfDay(item.timing.start, day.date, zone));
    }
  }
  return Math.floor(start / 60) * 60;
}

export interface PlacedBlock {
  item: CalendarItem;
  startMinute: number;
  endMinute: number;
  /** Horizontal place in the column, as fractions of its width (0–1). */
  left: number;
  width: number;
  /** How much of the block's width its title may use before a block drawn over it (0–1). */
  titleRoom: number;
}

/** Events starting less than an hour apart sit side by side (on Week an hour is 36px, room for
 * the earlier block's time and title); a later start draws on top, stepped right. */
const SIDE_BY_SIDE_MINUTES = 60;
const STEP = 0.12;
const MAX_INDENT = 0.62; // a block keeps over a third of the column

/** A time range to lay out beside the day's items (a preview's ghost), in minutes of the day. */
export type GhostSlot = { key: string; startMinute: number; endMinute: number };
export type PlacedGhost = GhostSlot & { left: number; width: number };

/** Timed items of one day, clipped to the day, laid out in lanes per overlap cluster. */
export function layoutDay(day: CalendarDay, zone: TimeZoneId): PlacedBlock[] {
  return layoutDayWithGhosts(day, zone, []).blocks;
}

/** `layoutDay` with ghosts placed in the same lanes as the items they overlap. */
export function layoutDayWithGhosts(
  day: CalendarDay,
  zone: TimeZoneId,
  ghosts: readonly GhostSlot[],
): { blocks: PlacedBlock[]; ghosts: PlacedGhost[] } {
  type Entry = Omit<PlacedBlock, "item"> & { item?: CalendarItem; ghost?: GhostSlot };
  const items: Entry[] = day.timed.flatMap((item) =>
    item.timing.kind === "timed"
      ? [
          {
            item,
            startMinute: minuteOfDay(item.timing.start, day.date, zone),
            endMinute: minuteOfDay(item.timing.end, day.date, zone),
            left: 0,
            width: 1,
            titleRoom: 1,
          },
        ]
      : [],
  );
  const blocks: Entry[] = [
    ...items,
    ...ghosts.map((ghost) => ({
      ghost,
      startMinute: ghost.startMinute,
      endMinute: ghost.endMinute,
      left: 0,
      width: 1,
      titleRoom: 1,
    })),
  ];
  // By start (longer first). Blocks starting within an hour of a group's first block share its
  // width in lanes. A later start begins a new group drawn on top (it comes later): on the right
  // half of a block it sits inside, else one step right of each group it overlaps.
  const sorted = [...blocks].sort(
    (a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute,
  );
  const overlaps = (a: Entry, b: Entry) =>
    a.startMinute < b.endMinute && b.startMinute < a.endMinute;
  const inside = (inner: Entry, outer: Entry) =>
    inner.startMinute > outer.startMinute && inner.endMinute <= outer.endMinute;
  type Group = { indent: number; first: number; members: Entry[]; lanes: Entry[][] };
  const groups: Group[] = [];
  const place = ({ indent, lanes }: Group) => {
    const laneWidth = (1 - indent) / lanes.length;
    lanes.forEach((lane, index) => {
      for (const block of lane) {
        // Grow right across neighbouring lanes that are free for this block's whole time.
        let span = 1;
        while (lanes[index + span]?.every((m) => !overlaps(m, block))) span++;
        block.left = indent + index * laneWidth;
        block.width = span * laneWidth;
      }
    });
  };
  for (const block of sorted) {
    let group = groups.at(-1);
    const joins =
      group !== undefined &&
      block.startMinute < group.first + SIDE_BY_SIDE_MINUTES &&
      group.members.some((m) => overlaps(m, block)) &&
      !group.members.some((m) => inside(block, m));
    if (!group || !joins) {
      if (group) place(group);
      const offsets = groups.flatMap((g) =>
        g.members
          .filter((m) => overlaps(m, block))
          .map((m) => (inside(block, m) ? m.left + m.width / 2 : g.indent + STEP)),
      );
      group = {
        indent: Math.min(MAX_INDENT, Math.max(0, ...offsets)),
        first: block.startMinute,
        members: [],
        lanes: [],
      };
      groups.push(group);
    }
    group.members.push(block);
    const free = group.lanes.find((lane) => lane.every((m) => !overlaps(m, block)));
    if (free) free.push(block);
    else group.lanes.push([block]);
  }
  const last = groups.at(-1);
  if (last) place(last);
  // A later block starting within the hour, over this one's text, cuts its title short.
  sorted.forEach((block, i) => {
    for (const over of sorted.slice(i + 1)) {
      if (
        over.startMinute < block.startMinute + SIDE_BY_SIDE_MINUTES &&
        overlaps(over, block) &&
        over.left > block.left &&
        over.left < block.left + block.width
      )
        block.titleRoom = Math.min(block.titleRoom, (over.left - block.left) / block.width);
    }
  });
  return {
    blocks: sorted.filter((e): e is PlacedBlock => e.item !== undefined),
    ghosts: sorted.flatMap((e) => (e.ghost ? [{ ...e.ghost, left: e.left, width: e.width }] : [])),
  };
}

export interface DayStats {
  plannedMinutes: number;
  freeMinutes: number;
  heavy: boolean;
  open: boolean;
}

/** What a day's stats are measured against: the areas switched off and the usual awake minutes. */
export interface DayStatsContext {
  off: ReadonlySet<LifeAreaId>;
  awakeMinutes: number;
  /** The day's placed sleep, as epoch-ms ranges: not free, though it isn't planned either. */
  asleep?: readonly (readonly [number, number])[];
}

/**
 * Planned: the union of timed minutes that count toward the day (`countsTowardDay`). Free: the
 * timeline's real minutes, from wall-clock `start` to midnight, less the planned and asleep ones in it.
 * Real minutes, so a 23- or 25-hour day is counted as it was lived. Heavy: planned reaches 60% of
 * the awake day.
 */
export function dayStats(
  day: CalendarDay,
  zone: TimeZoneId,
  start: number,
  ctx: DayStatsContext,
): DayStats {
  const dayStart = Date.parse(localMidnightInstant(day.date, zone));
  const dayEnd = Date.parse(localMidnightInstant(nextDate(day.date), zone));
  const timelineFrom = wallMinuteToMs(dayStart, start, zone);
  const busy = day.timed.flatMap((item) =>
    item.timing.kind === "timed" && countsTowardDay(item, ctx.off)
      ? [[Date.parse(item.timing.start), Date.parse(item.timing.end)] as const]
      : [],
  );
  const planned = unionMinutes(busy, dayStart, dayEnd);
  const takenInTimeline = unionMinutes([...busy, ...(ctx.asleep ?? [])], timelineFrom, dayEnd);
  return {
    plannedMinutes: planned,
    freeMinutes: Math.max(0, Math.round((dayEnd - timelineFrom) / MINUTE) - takenInTimeline),
    heavy: planned >= HEAVY_SHARE * ctx.awakeMinutes,
    open: planned < OPEN_MINUTES,
  };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Tuesday and Thursday are heavy. Sunday is open." or "" when no day is heavy or open. */
export function weekSentence(days: readonly { date: LocalDate; stats: DayStats }[]): string {
  const name = (date: LocalDate) => WEEKDAYS[new Date(Date.parse(date)).getUTCDay()] ?? "";
  const part = (names: string[], what: string) =>
    names.length === 0 ? null : `${joinNames(names)} ${names.length === 1 ? "is" : "are"} ${what}.`;
  return [
    part(
      days.filter((d) => d.stats.heavy).map((d) => name(d.date)),
      "heavy",
    ),
    part(
      days.filter((d) => d.stats.open).map((d) => name(d.date)),
      "open",
    ),
  ]
    .filter((p) => p !== null)
    .join(" ");
}

const BIG =
  /\b(final|finals|exam|exams|midterm|interview|presentation|showcase|competition|flight)\b|\bopen$/i;

/** Month: due, all-day and multi-day items, then timed items with a BIG title, in that order. */
export function bigItems(day: CalendarDay): CalendarItem[] {
  const multiDay = (item: CalendarItem) =>
    item.timing.kind === "timed" &&
    Date.parse(item.timing.end) - Date.parse(item.timing.start) >= DAY_MINUTES * MINUTE;
  return [
    ...day.due,
    ...day.allDay,
    ...day.timed.filter(multiDay),
    ...day.timed.filter((item) => !multiDay(item) && BIG.test(item.title)),
  ];
}

export interface NextUp {
  title: string;
  start: Instant;
}

export type NowState =
  | { current: { title: string; end: Instant; progress: number }; next: NextUp | null }
  | { current: null; freeUntil: Instant | null; next: NextUp | null };

/** The busy block under `nowMs` and the next one starting after it (the prototype's Now strip). */
export function nowState(day: CalendarDay, nowMs: number): NowState {
  const blocks = day.timed.flatMap((item) =>
    item.busy && item.timing.kind === "timed"
      ? [{ title: item.title, start: item.timing.start, end: item.timing.end }]
      : [],
  );
  const current = blocks.find((b) => Date.parse(b.start) <= nowMs && nowMs < Date.parse(b.end));
  const after = current ? Date.parse(current.end) : nowMs;
  const upcoming = blocks.find((b) => Date.parse(b.start) >= after);
  const next = upcoming ? { title: upcoming.title, start: upcoming.start } : null;
  if (!current) return { current: null, freeUntil: next?.start ?? null, next };
  const [s, e] = [Date.parse(current.start), Date.parse(current.end)];
  return {
    current: { title: current.title, end: current.end, progress: (nowMs - s) / (e - s) },
    next,
  };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The instant of wall-clock minute `minute` on the day starting at `dayStartMs`. */
function wallMinuteToMs(dayStartMs: number, minute: number, zone: TimeZoneId): number {
  const guess = dayStartMs + minute * MINUTE;
  return guess - (zoneOffsetMs(guess, zone) - zoneOffsetMs(dayStartMs, zone));
}

/** Minutes covered by the union of `ranges`, clipped to `[from, to)`. */
function unionMinutes(ranges: ReadonlyArray<readonly [number, number]>, from: number, to: number) {
  const clipped = ranges
    .map(([s, e]) => [Math.max(s, from), Math.min(e, to)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [runStart, runEnd] = [-Infinity, -Infinity];
  for (const [s, e] of clipped) {
    if (s > runEnd) {
      if (runEnd > runStart) total += runEnd - runStart;
      [runStart, runEnd] = [s, e];
    } else runEnd = Math.max(runEnd, e);
  }
  if (runEnd > runStart) total += runEnd - runStart;
  return Math.round(total / MINUTE);
}

function nextDate(date: LocalDate): string {
  return new Date(Date.parse(date) + DAY_MINUTES * MINUTE).toISOString().slice(0, 10);
}
