import { endInstant } from "@/components/editor/draft";
import { addDays, minuteOfDay, wallTimeToInstant, type TimingInput } from "@/modules/events/domain";
import {
  canonicalInstant,
  localDateAt,
  type Instant,
  zoneOffsetMs,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

export type Timed = Extract<TimingInput, { kind: "timed" }>;

export const SNAP_MINUTES = 15;
export const LAST_MOVE_START = 1440 - SNAP_MINUTES;
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

export const snap = (minute: number) => Math.round(minute / SNAP_MINUTES) * SNAP_MINUTES;

/** Unsnapped minute of the day for `y` px below the column top. */
export const minuteAtY = (y: number, timelineStart: number, pxPerMinute: number) =>
  clamp(timelineStart + y / pxPerMinute, timelineStart, 1440);

export function createRange(from: number, to: number, timelineStart: number) {
  const at = (m: number) => clamp(snap(m), timelineStart, 1440);
  const a = Math.min(at(from), at(to));
  const b = Math.max(at(from), at(to));
  if (b - a >= SNAP_MINUTES) return { start: a, end: b };
  return a + SNAP_MINUTES > 1440
    ? { start: LAST_MOVE_START, end: 1440 }
    : { start: a, end: a + SNAP_MINUTES };
}

/**
 * The block's start moved by the pointer's distance from where it pressed, snapped: an off-grid
 * start keeps its offset, and a wiggle within the snap moves nothing. Minutes are from the column's
 * midnight, so a start the day before is below 0; `earliest` is the timeline's top, or lower for
 * such a block.
 */
export const movedStart = (
  pointerMinute: number,
  pressMinute: number,
  blockStart: number,
  earliest: number,
) =>
  clamp(
    blockStart + snap(pointerMinute - pressMinute),
    earliest,
    Math.max(LAST_MOVE_START, blockStart),
  );

/** The segment's end moved by the pointer's snapped distance; at least 15 minutes long. */
export const resizedEnd = (
  pointerMinute: number,
  pressMinute: number,
  segmentEnd: number,
  segmentStart: number,
) =>
  clamp(
    segmentEnd + snap(pointerMinute - pressMinute),
    Math.min(segmentEnd, segmentStart + SNAP_MINUTES),
    1440,
  );

const DAY_MS = 86_400_000;

/** The instants of `minute` on `date`: two in fall-back's repeated hour, else one. */
function wallInstants(date: LocalDate, minute: number, zone: TimeZoneId): [number, number?] {
  const first = Date.parse(wallTimeToInstant(date, minute, zone));
  const after = zoneOffsetMs(first + DAY_MS, zone);
  const second = first + zoneOffsetMs(first, zone) - after;
  return second > first && zoneOffsetMs(second, zone) === after ? [first, second] : [first];
}

/**
 * Moves to `date` at `startMinute`, keeping the duration in absolute time. An event in the second
 * of fall-back's repeated hours stays in it, so a drop in place is a no-op, not an hour earlier.
 */
export function movedTiming(
  timing: Timed,
  date: LocalDate,
  startMinute: number,
  zone: TimeZoneId,
): Timed {
  const was = Date.parse(timing.start);
  const [first, second] = wallInstants(date, startMinute, zone);
  const start = second !== undefined && isSecondOfRepeat(timing.start, zone) ? second : first;
  const duration = Date.parse(timing.end) - was;
  return { kind: "timed", start: canonicalInstant(start), end: canonicalInstant(start + duration) };
}

/** Whether `instant` is the second of its wall time, in fall-back's repeated hour. */
function isSecondOfRepeat(instant: Instant, zone: TimeZoneId) {
  const at = Date.parse(instant);
  const date = localDateAt(at, zone) as LocalDate;
  return wallInstants(date, minuteOfDay(instant, date, zone), zone)[1] === at;
}

/**
 * Ends at `endMinute` of `date` (1440 is midnight after it); the start never changes. An end in the
 * second of fall-back's repeated hours stays in it, so a resize in place is a no-op.
 */
export function resizedTiming(
  timing: Timed,
  date: LocalDate,
  endMinute: number,
  zone: TimeZoneId,
): Timed {
  const [endDate, minute] = endMinute >= 1440 ? [addDays(date, 1), 0] : [date, endMinute];
  const [, second] = wallInstants(endDate, minute, zone);
  const end =
    second !== undefined && isSecondOfRepeat(timing.end, zone)
      ? canonicalInstant(second)
      : endInstant(endDate, minute, zone, timing.start);
  return { ...timing, end };
}
