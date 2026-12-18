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

/** Bed and wake `by` minutes later (earlier when negative), on the clock. */
export const shift = ({ bed, wake }: { bed: number; wake: number }, by: number) => ({
  bed: (bed + by + 1440) % 1440,
  wake: (wake + by + 1440) % 1440,
});
