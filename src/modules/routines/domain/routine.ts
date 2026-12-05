import { z } from "zod";
import {
  DurationMinutesSchema,
  GoalIdSchema,
  LifeAreaIdSchema,
  LocalTimeSchema,
  NotesSchema,
  OwnedEntityFields,
  RoutineIdSchema,
  TimeZoneIdSchema,
  TitleSchema,
  WeekdaysSchema,
} from "@/modules/shared/domain";

/**
 * How often a routine should happen. `fixed` pins it to specific weekdays and
 * times; `flexible` states a target count per period and lets the planner (or
 * the user) choose when.
 */
export const RoutineCadenceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("fixed"),
    weekdays: WeekdaysSchema.refine((days) => days.length > 0, "Pick at least one weekday"),
    startTime: LocalTimeSchema,
    timeZone: TimeZoneIdSchema,
  }),
  z
    .object({
      kind: z.literal("flexible"),
      period: z.enum(["day", "week", "month"]),
      minTimes: z.number().int().min(1).max(31),
      maxTimes: z.number().int().min(1).max(31),
      preferredWeekdays: WeekdaysSchema,
    })
    .refine((c) => c.minTimes <= c.maxTimes, {
      message: "minTimes cannot exceed maxTimes",
      path: ["maxTimes"],
    }),
]);
export type RoutineCadence = z.infer<typeof RoutineCadenceSchema>;

export const RoutineSchema = z.object({
  id: RoutineIdSchema,
  ...OwnedEntityFields,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  goalId: GoalIdSchema.nullable(),
  title: TitleSchema,
  notes: NotesSchema.nullable(),
  durationMinutes: DurationMinutesSchema.refine((m) => m > 0, "Duration must be positive"),
  cadence: RoutineCadenceSchema,
  /** Optional routines are suggested only when there is genuine slack. */
  optional: z.boolean(),
  active: z.boolean(),
});
export type Routine = z.infer<typeof RoutineSchema>;
