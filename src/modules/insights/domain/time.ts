import { addDays, minuteOfDay, weekStartOf, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import {
  localDateAt,
  localMidnightInstant,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

const MINUTE = 60_000;
const HISTORY_WEEKS = 9; // 8 full weeks plus this one

/** A local week; `end` is exclusive. */
export type Week = { start: LocalDate; end: LocalDate };

/** The last 8 full weeks plus this one, oldest first. */
export function historyWeeks(today: LocalDate, weekStartsOn: "monday" | "sunday"): Week[] {
  const current = weekStartOf(today, weekStartsOn);
  return Array.from({ length: HISTORY_WEEKS }, (_, i) => {
    const start = addDays(current, (i - (HISTORY_WEEKS - 1)) * 7);
    return { start, end: addDays(start, 7) };
  });
}

/** One timed event on one local day, clipped to that day. */
export type Span = {
  key: string;
  title: string;
  lifeAreaId: LifeAreaId | null;
  /** A second area the event counts under; null for most. */
  alsoLifeAreaId: LifeAreaId | null;
  /** Copied from the item, so `countsTowardDay` works on a span. */
  busy: boolean;
  kind: CalendarItem["kind"];
  task?: CalendarItem["task"];
  start: Instant;
  end: Instant;
  date: LocalDate;
};

export function spansOf(days: readonly CalendarDay[], zone: TimeZoneId): Span[] {
  const spans: Span[] = [];
  for (const day of days) {
    const dayStart = Date.parse(localMidnightInstant(day.date, zone));
    const dayEnd = Date.parse(localMidnightInstant(addDays(day.date, 1), zone));
    for (const item of day.timed) {
      if (item.kind !== "event" || item.timing.kind !== "timed") continue;
      const start = Math.max(Date.parse(item.timing.start), dayStart);
      const end = Math.min(Date.parse(item.timing.end), dayEnd);
      if (end <= start) continue;
      spans.push({
        key: item.key,
        title: item.title,
        lifeAreaId: item.lifeAreaId,
        alsoLifeAreaId: item.alsoLifeAreaId,
        busy: item.busy,
        kind: item.kind,
        task: item.task,
        start: new Date(start).toISOString() as Instant,
        end: new Date(end).toISOString() as Instant,
        date: day.date,
      });
    }
  }
  return spans;
}

type AreaMinutes = Map<LifeAreaId | null, number>;

/** "full" counts a two-area event whole under each area; "half" splits it, so the total stays real time. */
export type Share = "full" | "half";

/** The areas a span counts under, each with its weight. */
function sharesOf(s: Span, share: Share): [LifeAreaId | null, number][] {
  if (s.alsoLifeAreaId === null || s.alsoLifeAreaId === s.lifeAreaId) return [[s.lifeAreaId, 1]];
  const w = share === "half" ? 0.5 : 1;
  return [
    [s.lifeAreaId, w],
    [s.alsoLifeAreaId, w],
  ];
}

/** Minutes per area on local days `[from, to)`, overlaps in one area on one day merged, counted up to `until`. */
export function minutesByArea(
  spans: readonly Span[],
  range: { from: LocalDate; to: LocalDate },
  until: Instant,
  share: Share = "full",
): AreaMinutes {
  const cap = Date.parse(until);
  const groups = new Map<string, { area: LifeAreaId | null; ranges: [number, number, number][] }>();
  for (const s of spans) {
    if (s.date < range.from || s.date >= range.to) continue;
    const end = Math.min(Date.parse(s.end), cap);
    const start = Date.parse(s.start);
    if (end <= start) continue;
    for (const [area, w] of sharesOf(s, share)) {
      const id = `${s.date}|${area ?? ""}`;
      const group = groups.get(id) ?? { area, ranges: [] };
      group.ranges.push([start, end, w]);
      groups.set(id, group);
    }
  }
  const totals: AreaMinutes = new Map();
  for (const { area, ranges } of groups.values()) {
    // Between consecutive boundaries, the heaviest covering range counts once.
    const edges = [...new Set(ranges.flatMap(([a, b]) => [a, b]))].sort((a, b) => a - b);
    let ms = 0;
    for (let i = 0; i + 1 < edges.length; i++) {
      const w = Math.max(
        0,
        ...ranges.filter(([a, b]) => a <= edges[i]! && b >= edges[i + 1]!).map((r) => r[2]),
      );
      ms += (edges[i + 1]! - edges[i]!) * w;
    }
    totals.set(area, (totals.get(area) ?? 0) + ms / MINUTE);
  }
  return totals;
}

/** One map per week; the current week counts only up to `now`. */
export function weeklyMinutes(
  spans: readonly Span[],
  weeks: readonly Week[],
  now: Instant,
  share: Share = "full",
): AreaMinutes[] {
  return weeks.map((w) => minutesByArea(spans, { from: w.start, to: w.end }, now, share));
}

/**
 * One map per week, each counted up to the same weekday and wall time as `now` in its own week,
 * so this week so far is compared with a usual week so far.
 */
export function weeklyMinutesSoFar(
  spans: readonly Span[],
  weeks: readonly Week[],
  now: Instant,
  zone: TimeZoneId,
  share: Share = "full",
): AreaMinutes[] {
  const last = weeks.at(-1)!;
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  const k = daysBetween(last.start, today);
  const minute = minuteOfDay(now, today, zone);
  return weeks.map((w) =>
    minutesByArea(
      spans,
      { from: w.start, to: w.end },
      w === last ? now : wallTimeToInstant(addDays(w.start, k), minute, zone),
      share,
    ),
  );
}

export type Bucket = "morning" | "afternoon" | "evening" | "night";

// Wall-clock segments of a day, in minutes: night wraps midnight, so it is two segments.
const SEGMENTS: readonly [number, number, Bucket][] = [
  [0, 300, "night"],
  [300, 720, "morning"],
  [720, 1020, "afternoon"],
  [1020, 1260, "evening"],
  [1260, 1440, "night"],
];

const emptyBuckets = (): Record<Bucket, number> => ({
  morning: 0,
  afternoon: 0,
  evening: 0,
  night: 0,
});

/** Minutes per area split across the time-of-day buckets, by wall time in `zone`. */
export function bucketMinutes(
  spans: readonly Span[],
  zone: TimeZoneId,
  share: Share = "full",
): Map<LifeAreaId | null, Record<Bucket, number>> {
  const out = new Map<LifeAreaId | null, Record<Bucket, number>>();
  for (const s of spans) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    for (const [area, w] of sharesOf(s, share)) {
      const row = out.get(area) ?? emptyBuckets();
      for (const [from, to, bucket] of SEGMENTS) {
        const segStart = Date.parse(wallTimeToInstant(s.date, from, zone));
        const segEnd =
          to === 1440
            ? Date.parse(localMidnightInstant(addDays(s.date, 1), zone))
            : Date.parse(wallTimeToInstant(s.date, to, zone));
        const overlap = Math.min(end, segEnd) - Math.max(start, segStart);
        if (overlap > 0) row[bucket] += (overlap / MINUTE) * w;
      }
      out.set(area, row);
    }
  }
  return out;
}

export function bucketOfInstant(at: Instant, zone: TimeZoneId): Bucket {
  const minute = minuteOfDay(at, localDateAt(Date.parse(at), zone) as LocalDate, zone);
  return SEGMENTS.find(([from, to]) => minute >= from && minute < to)![2];
}

/** "45m", "1h", "2.5h", "27h"; 0 is "0h". */
export function hoursText(minutes: number): string {
  const m = Math.round(minutes);
  if (m > 0 && m < 60) return `${m}m`;
  return `${Number((minutes / 60).toFixed(1))}h`;
}

/** Whole local days from `from` to `to` (LocalDate arithmetic; negative if `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
