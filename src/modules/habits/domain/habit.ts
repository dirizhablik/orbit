import { z } from "zod";
import {
  HabitIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TitleSchema,
  type HabitId,
  type LocalDate,
} from "@/modules/shared/domain";

export const HabitCadenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("per_week"), times: z.number().int().min(1).max(14) }),
  z.object({ kind: z.literal("every_days"), days: z.number().int().min(1).max(60) }),
]);
export type HabitCadence = z.infer<typeof HabitCadenceSchema>;

/** Where a habit's counts come from: calendar events, daily check-offs, or either. */
export const HabitCountingSchema = z.enum(["events", "checkoff", "both"]);

/** Trimmed; an empty keyword means "no keyword". */
export const HabitKeywordSchema = z
  .string()
  .trim()
  .max(200)
  .nullable()
  .transform((k) => (k === null || k === "" ? null : k));

export const HabitSchema = z.object({
  id: HabitIdSchema,
  lifeAreaId: LifeAreaIdSchema,
  title: TitleSchema,
  cadence: HabitCadenceSchema,
  counting: HabitCountingSchema,
  keyword: HabitKeywordSchema,
  active: z.boolean(),
  createdAt: InstantSchema,
});
export type Habit = z.infer<typeof HabitSchema>;

export const HabitCheckoffSchema = z.object({ habitId: HabitIdSchema, date: LocalDateSchema });
export type HabitCheckoff = { habitId: HabitId; date: LocalDate };

export function cadenceText(c: HabitCadence): string {
  if (c.kind === "per_week") {
    return c.times === 1
      ? "Once a week"
      : c.times === 2
        ? "Twice a week"
        : `${c.times} times a week`;
  }
  if (c.days === 1) return "Every day";
  if (c.days === 7) return "Every week";
  if (c.days === 14) return "Every 2 weeks";
  return `Every ${c.days} days`;
}

/** Occurrences a week needs to fill its square. */
export function weekTarget(c: HabitCadence): number {
  return c.kind === "per_week" ? c.times : Math.ceil(7 / c.days);
}

/** Days between occurrences when the habit is on track. */
export function expectedGapDays(c: HabitCadence): number {
  return c.kind === "per_week" ? 7 / c.times : c.days;
}
