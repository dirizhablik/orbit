import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import {
  canonicalInstant,
  localDateAt,
  rangesOverlap,
  utcMs,
  zoneOffsetMs,
  type Instant,
  type InstantRange,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

export const SLOT_WINDOW = {
  startMinute: 540,
  endMinute: 1320,
  stepMinutes: 30,
  days: 14,
} as const;

const MINUTE_MS = 60_000;

/** The first free half-hour-aligned slot of `minutes` in the next 14 local days, or null. */
export function findFreeSlot(input: {
  busy: readonly InstantRange[];
  minutes: number;
  now: Instant;
  zone: TimeZoneId;
  /** Latest end of a slot; defaults to the window's end. */
  endMinute?: number;
}): Instant | null {
  const { busy, minutes, now, zone, endMinute = SLOT_WINDOW.endMinute } = input;
  const nowMs = Date.parse(now);
  const step = SLOT_WINDOW.stepMinutes * MINUTE_MS;
  // Today's earliest start, as wall-clock ms: now rounded up to the next half hour.
  const earliestWall = Math.ceil((nowMs + zoneOffsetMs(nowMs, zone)) / step) * step;
  const today = localDateAt(nowMs, zone) as LocalDate;

  for (let day = 0; day < SLOT_WINDOW.days; day++) {
    const date = addDays(today, day);
    const [y = 0, mo = 0, d = 0] = date.split("-").map(Number);
    for (
      let minute = SLOT_WINDOW.startMinute;
      minute + minutes <= endMinute;
      minute += SLOT_WINDOW.stepMinutes
    ) {
      const wall = utcMs(y, mo, d, 0, 0, 0) + minute * MINUTE_MS;
      if (wall < earliestWall) continue;
      const start = wallTimeToInstant(date, minute, zone);
      const startMs = Date.parse(start);
      // A wall time in the spring-forward gap comes back shifted; skip it.
      if (startMs + zoneOffsetMs(startMs, zone) !== wall) continue;
      const slot = { start, end: canonicalInstant(startMs + minutes * MINUTE_MS) };
      if (!busy.some((range) => rangesOverlap(slot, range))) return start;
    }
  }
  return null;
}

/** The first free half-hour slot on one local day, from `fromMinute` (and now, if today), or null. */
export function findSlotOnDay(input: {
  busy: readonly InstantRange[];
  minutes: number;
  date: LocalDate;
  fromMinute: number;
  now: Instant;
  zone: TimeZoneId;
  endMinute?: number;
  /** Where the day's half-hour grid starts; defaults to the window's 9am. */
  startMinute?: number;
}): Instant | null {
  const {
    busy,
    minutes,
    date,
    fromMinute,
    now,
    zone,
    endMinute = SLOT_WINDOW.endMinute,
    startMinute = SLOT_WINDOW.startMinute,
  } = input;
  const nowMs = Date.parse(now);
  const step = SLOT_WINDOW.stepMinutes * MINUTE_MS;
  const earliestWall =
    localDateAt(nowMs, zone) === date
      ? Math.ceil((nowMs + zoneOffsetMs(nowMs, zone)) / step) * step
      : -Infinity;
  const [y = 0, mo = 0, d = 0] = date.split("-").map(Number);
  for (let minute = startMinute; minute + minutes <= endMinute; minute += SLOT_WINDOW.stepMinutes) {
    if (minute < fromMinute) continue;
    const wall = utcMs(y, mo, d, 0, 0, 0) + minute * MINUTE_MS;
    if (wall < earliestWall) continue;
    const start = wallTimeToInstant(date, minute, zone);
    const startMs = Date.parse(start);
    // A wall time in the spring-forward gap comes back shifted; skip it.
    if (startMs + zoneOffsetMs(startMs, zone) !== wall) continue;
    const slot = { start, end: canonicalInstant(startMs + minutes * MINUTE_MS) };
    if (!busy.some((range) => rangesOverlap(slot, range))) return start;
  }
  return null;
}

/** Greedy: each item takes the first free slot, which is then busy for the items after it. */
export function assignSlots<T>(
  items: readonly T[],
  input: {
    busy: readonly InstantRange[];
    now: Instant;
    zone: TimeZoneId;
    minutesOf: (item: T) => number;
    endMinute?: number;
  },
): Map<T, Instant | null> {
  const busy = [...input.busy];
  const slots = new Map<T, Instant | null>();
  for (const item of items) {
    const minutes = input.minutesOf(item);
    const start = findFreeSlot({
      busy,
      minutes,
      now: input.now,
      zone: input.zone,
      endMinute: input.endMinute,
    });
    slots.set(item, start);
    if (start) {
      busy.push({
        start,
        end: canonicalInstant(Date.parse(start) + minutes * MINUTE_MS),
      });
    }
  }
  return slots;
}
