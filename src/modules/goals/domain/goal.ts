import { z } from "zod";
import {
  GoalIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  NotesSchema,
  OwnedEntityFields,
  PrioritySchema,
  TitleSchema,
} from "@/modules/shared/domain";

export const GoalStatusSchema = z.enum(["active", "paused", "achieved", "abandoned"]);
export type GoalStatus = z.infer<typeof GoalStatusSchema>;

/**
 * Optional measurable progress. Many meaningful goals ("be a better friend")
 * have no metric, so `measure` is nullable by design.
 */
export const GoalMeasureSchema = z
  .object({
    unit: z.string().trim().min(1).max(40),
    target: z.number().positive(),
    current: z.number().min(0),
  })
  .nullable();

export const GoalSchema = z.object({
  id: GoalIdSchema,
  ...OwnedEntityFields,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  title: TitleSchema,
  description: NotesSchema.nullable(),
  status: GoalStatusSchema,
  priority: PrioritySchema,
  /** Soft target; goals are allowed to have no deadline at all. */
  targetDate: LocalDateSchema.nullable(),
  measure: GoalMeasureSchema,
  achievedAt: InstantSchema.nullable(),
});
export type Goal = z.infer<typeof GoalSchema>;

/** Progress in [0, 1], or null for goals without a measure. */
export function goalProgress(goal: Pick<Goal, "measure">): number | null {
  if (goal.measure === null) return null;
  return Math.min(1, goal.measure.current / goal.measure.target);
}
