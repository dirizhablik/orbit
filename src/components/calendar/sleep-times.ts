import type { SleepBasic } from "@/modules/basics/domain";
import { minuteOfDay } from "@/modules/events/domain";
import {
  localDateAt,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

/** A night's bed and wake as wall-clock minutes (0-1439), as a sleep override stores them. */
export function sleepTimes(sleep: SleepBasic, zone: TimeZoneId): { bed: number; wake: number } {
  const wall = (at: Instant) =>
    minuteOfDay(at, localDateAt(Date.parse(at), zone) as LocalDate, zone);
  return { bed: wall(sleep.start), wake: wall(sleep.end) };
}

const onGrid = (m: number) => (Math.round(m / 15) * 15 + 1440) % 1440;

/**
 * Bed and wake on the 15-minute grid a saved night uses: a night Orbit pushed to an event's end
 * (01:20) is saved and shown at the nearest step.
 */
export const gridTimes = ({ bed, wake }: { bed: number; wake: number }) => ({
  bed: onGrid(bed),
  wake: onGrid(wake),
});

/** Bed and wake `by` minutes later (earlier when negative), on the clock and the grid. */
export const shift = ({ bed, wake }: { bed: number; wake: number }, by: number) =>
  gridTimes({ bed: bed + by, wake: wake + by });
