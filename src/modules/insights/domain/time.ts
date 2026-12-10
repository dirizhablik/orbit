import { addDays, minuteOfDay, weekStartOf, wallTimeToInstant } from "@/modules/events/domain";
import type { CalendarDay } from "@/modules/events/domain/calendar";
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
        start: new Date(start).toISOString() as Instant,
        end: new Date(end).toISOString() as Instant,
        date: day.date,
      });
    }
  }
  return spans;
}

type AreaMinutes = Map<LifeAreaId | null, number>;

/** Minutes per area on local days `[from, to)`, overlaps in one area on one day merged, counted up to `until`. */
export function minutesByArea(
  spans: readonly Span[],
  range: { from: LocalDate; to: LocalDate },
  until: Instant,
): AreaMinutes {
  const cap = Date.parse(until);
  const groups = new Map<string, { area: LifeAreaId | null; ranges: [number, number][] }>();
  for (const s of spans) {
    if (s.date < range.from || s.date >= range.to) continue;
    const end = Math.min(Date.parse(s.end), cap);
    const start = Date.parse(s.start);
    if (end <= start) continue;
    const id = `${s.date}|${s.lifeAreaId ?? ""}`;
    const group = groups.get(id) ?? { area: s.lifeAreaId, ranges: [] };
    group.ranges.push([start, end]);
    groups.set(id, group);
  }
  const totals: AreaMinutes = new Map();
  for (const { area, ranges } of groups.values()) {
    ranges.sort((a, b) => a[0] - b[0]);
    let ms = 0;
    let [curStart, curEnd] = ranges[0]!;
    for (const [start, end] of ranges.slice(1)) {
      if (start > curEnd) {
        ms += curEnd - curStart;
        [curStart, curEnd] = [start, end];
      } else curEnd = Math.max(curEnd, end);
    }
    ms += curEnd - curStart;
    totals.set(area, (totals.get(area) ?? 0) + ms / MINUTE);
  }
  return totals;
}

/** One map per week; the current week counts only up to `now`. */
export function weeklyMinutes(
  spans: readonly Span[],
  weeks: readonly Week[],
  now: Instant,
): AreaMinutes[] {
  return weeks.map((w) => minutesByArea(spans, { from: w.start, to: w.end }, now));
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
): Map<LifeAreaId | null, Record<Bucket, number>> {
  const out = new Map<LifeAreaId | null, Record<Bucket, number>>();
  for (const s of spans) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    const row = out.get(s.lifeAreaId) ?? emptyBuckets();
    for (const [from, to, bucket] of SEGMENTS) {
      const segStart = Date.parse(wallTimeToInstant(s.date, from, zone));
      const segEnd =
        to === 1440
          ? Date.parse(localMidnightInstant(addDays(s.date, 1), zone))
          : Date.parse(wallTimeToInstant(s.date, to, zone));
      const overlap = Math.min(end, segEnd) - Math.max(start, segStart);
      if (overlap > 0) row[bucket] += overlap / MINUTE;
    }
    out.set(s.lifeAreaId, row);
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
