import { endInstant } from "@/components/editor/draft";
import { addDays, wallTimeToInstant, type TimingInput } from "@/modules/events/domain";
import { canonicalInstant, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";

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

export const movedStart = (pointerMinute: number, grabOffset: number, timelineStart: number) =>
  clamp(snap(pointerMinute - grabOffset), timelineStart, LAST_MOVE_START);

export const resizedEnd = (pointerMinute: number, segmentStart: number) =>
  clamp(snap(pointerMinute), segmentStart + SNAP_MINUTES, 1440);

/** Moves to `date` at `startMinute`, keeping the duration in absolute time. */
export function movedTiming(
  timing: Timed,
  date: LocalDate,
  startMinute: number,
  zone: TimeZoneId,
): Timed {
  const start = wallTimeToInstant(date, startMinute, zone);
  const duration = Date.parse(timing.end) - Date.parse(timing.start);
  return { kind: "timed", start, end: canonicalInstant(Date.parse(start) + duration) };
}

/** Ends at `endMinute` of `date` (1440 is midnight after it); the start never changes. */
export function resizedTiming(
  timing: Timed,
  date: LocalDate,
  endMinute: number,
  zone: TimeZoneId,
): Timed {
  const [endDate, minute] = endMinute >= 1440 ? [addDays(date, 1), 0] : [date, endMinute];
  return { ...timing, end: endInstant(endDate, minute, zone, timing.start) };
}
