import { z } from "zod";

/** Minutes of the day on a 15-minute step. */
const minute = (max: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(max)
    .refine((m) => m % 15 === 0, "15-minute step");

export const RoutineSchema = z
  .object({
    meals: z
      .object({ breakfast: minute(1439), lunch: minute(1439), dinner: minute(1439) })
      .strict(),
    up: minute(1439),
    /** 0-1440; values under 720 mean after midnight (see `bedMinute`). */
    bed: minute(1440),
    /** Values under 720 mean after midnight (see `heavyAfterMinute`). */
    heavyAfter: minute(1439),
    protectMeals: z.boolean(),
  })
  .strict();
export type Routine = z.infer<typeof RoutineSchema>;

export const DEFAULT_ROUTINE: Routine = {
  meals: { breakfast: 510, lunch: 750, dinner: 1110 },
  up: 480,
  bed: 1440,
  heavyAfter: 1320,
  protectMeals: true,
};

export type MealName = keyof Routine["meals"];

export const MEAL_WINDOWS: Record<MealName, { from: number; to: number }> = {
  breakfast: { from: 420, to: 630 },
  lunch: { from: 690, to: 900 },
  dinner: { from: 1020, to: 1260 },
};

/** Bed time as minutes after the day's midnight: 00:30 is 1470, so it sorts after 23:00. */
export function bedMinute(r: Routine): number {
  return r.bed < 720 ? r.bed + 1440 : r.bed;
}

/** "No heavy work after" as minutes after the day's midnight: 01:00 is 1500, as `bedMinute`. */
export function heavyAfterMinute(r: Routine): number {
  return r.heavyAfter < 720 ? r.heavyAfter + 1440 : r.heavyAfter;
}

/**
 * Wall-minute ranges of any date where nothing is suggested: from the heavy-work cutoff (or
 * wind-down, if first) to the usual wake, cut at midnight. Default: `[[0, 480], [1320, 1440]]`.
 */
export function offRanges(r: Routine): Array<[number, number]> {
  const from = Math.min(heavyAfterMinute(r), bedMinute(r) - 60) % 1440;
  const length = (((r.up - from) % 1440) + 1440) % 1440;
  if (length === 0) return [];
  return from + length <= 1440
    ? [[from, from + length]]
    : [
        [0, from + length - 1440],
        [from, 1440],
      ];
}

/** Minutes of sleep the routine plans, bed to up; 0 means no sleep. */
export function sleepTarget(r: Routine): number {
  return (((r.up - bedMinute(r)) % 1440) + 1440) % 1440;
}

/** The routine's night in minutes after the night date's midnight: 00:00 to 08:00 is 1440-1920. */
export function usualNight(r: Routine): { bed: number; wake: number } {
  const bed = bedMinute(r);
  return { bed, wake: bed + sleepTarget(r) };
}
