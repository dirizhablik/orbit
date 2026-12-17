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
  stepMinutes: 30,
  days: 14,
} as const;

/** Wall-minute ranges `[from, to)` of a date where no slot may go (the routine's `offRanges`). */
export type OffRanges = readonly (readonly [number, number])[];

const MINUTE_MS = 60_000;

/**
 * The first free slot on `date`'s half-hour grid (00:00 to 24:00), from `fromMinute` and
 * `earliestWall` (wall-clock ms), outside `off` and `busy`, or null.
 */
function firstOnDay(
  date: LocalDate,
  input: {
    busy: readonly InstantRange[];
    minutes: number;
    zone: TimeZoneId;
    off: OffRanges;
    fromMinute: number;
    earliestWall: number;
  },
): Instant | null {
  const { busy, minutes, zone, off, fromMinute, earliestWall } = input;
  const [y = 0, mo = 0, d = 0] = date.split("-").map(Number);
  // shortcut: a slot never crosses midnight (as the add bar), so a night shift's 23:30 hour waits
  // for 00:00; let slots run into the next date if night-shift users miss those starts.
  for (let minute = 0; minute + minutes <= 1440; minute += SLOT_WINDOW.stepMinutes) {
    if (minute < fromMinute) continue;
    if (off.some(([from, to]) => minute < to && from < minute + minutes)) continue;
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

/** Now rounded up to the next half hour, as wall-clock ms in `zone`. */
const earliestWallAt = (now: Instant, zone: TimeZoneId) => {
  const nowMs = Date.parse(now);
  const step = SLOT_WINDOW.stepMinutes * MINUTE_MS;
  return Math.ceil((nowMs + zoneOffsetMs(nowMs, zone)) / step) * step;
};

/** The first free half-hour-aligned slot of `minutes` in the next 14 local days, or null. */
export function findFreeSlot(input: {
  busy: readonly InstantRange[];
  minutes: number;
  now: Instant;
  zone: TimeZoneId;
  off: OffRanges;
}): Instant | null {
  const { now, zone } = input;
  const earliestWall = earliestWallAt(now, zone);
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  for (let day = 0; day < SLOT_WINDOW.days; day++) {
    const start = firstOnDay(addDays(today, day), { ...input, fromMinute: 0, earliestWall });
    if (start) return start;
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
  off: OffRanges;
}): Instant | null {
  const { date, now, zone } = input;
  const earliestWall =
    localDateAt(Date.parse(now), zone) === date ? earliestWallAt(now, zone) : -Infinity;
  return firstOnDay(date, { ...input, earliestWall });
}

/** Greedy: each item takes the first free slot, which is then busy for the items after it. */
export function assignSlots<T>(
  items: readonly T[],
  input: {
    busy: readonly InstantRange[];
    now: Instant;
    zone: TimeZoneId;
    minutesOf: (item: T) => number;
    off: OffRanges;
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
      off: input.off,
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
