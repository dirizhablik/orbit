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

/** Bed time as minutes after the day's midnight: 00:30 is 1470, so it sorts after 23:00. */
export function bedMinute(r: Routine): number {
  return r.bed < 720 ? r.bed + 1440 : r.bed;
}

/** "No heavy work after" as minutes after the day's midnight: 01:00 is 1500, as `bedMinute`. */
export function heavyAfterMinute(r: Routine): number {
  return r.heavyAfter < 720 ? r.heavyAfter + 1440 : r.heavyAfter;
}

const mod1440 = (m: number) => ((m % 1440) + 1440) % 1440;

/**
 * Where the usual awake day ends: the heavy-work cutoff or wind-down (bed less an hour), whichever
 * comes first after waking. Minutes after the wake day's midnight, so past 1440 for a night shift.
 */
export function awakeEndMinute(r: Routine): number {
  // A limit at the wake minute itself is a full day away, not zero awake minutes.
  const after = (m: number) => mod1440(m - r.up) || 1440;
  return r.up + Math.min(after(r.heavyAfter), after(r.bed - 60));
}

/** Wall-minute ranges `[from, to)` of a date where nothing is suggested, sorted. */
export type OffRanges = Array<[number, number]>;

/**
 * Off hours: from `awakeEndMinute` to the next wake, cut at midnight into wall-minute ranges of
 * any date. Default: `[[0, 480], [1320, 1440]]`.
 */
export function offRanges(r: Routine): OffRanges {
  const end = awakeEndMinute(r);
  const from = end % 1440;
  const length = r.up + 1440 - end;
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

/**
 * When a meal can happen: 90 minutes before to 150 after the user's own time, clipped to the
 * usual awake span so it never reaches into sleep or wind-down. A meal outside that span (a
 * night-shift meal) is not clipped. Wall minutes of the day, within 0-1440.
 */
export function mealWindow(r: Routine, name: MealName): { from: number; to: number } {
  const m = r.meals[name];
  const rel = mod1440(m - r.up);
  const awakeLen = mod1440(r.bed - 60 - r.up);
  const [before, after] =
    rel > awakeLen ? [90, 150] : [Math.min(90, rel), Math.min(150, awakeLen - rel)];
  return { from: Math.max(0, m - before), to: Math.min(1440, m + after) };
}
