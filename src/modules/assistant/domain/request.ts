import { z } from "zod";
import { LocalDateSchema, type LocalDate } from "@/modules/shared/domain";

export const MoodSchema = z.enum(["any", "focus", "low", "social"]);
export type Mood = z.infer<typeof MoodSchema>;

/** What a question is asking, however it was read (rules or AI). Planners decide from this alone. */
export const AssistantRequestSchema = z.object({
  intent: z.enum(["free_time", "should_i", "fit_new", "plan_day", "week_recap"]),
  when: z
    .object({
      day: LocalDateSchema.nullable(),
      /** Wall-clock minutes from midnight in the profile zone. */
      minute: z.number().int().min(0).max(1440).nullable(),
    })
    .nullable(),
  mood: MoodSchema.nullable(),
  activity: z.string().min(1).max(100).nullable(),
  timesPerWeek: z.number().int().min(1).max(14).nullable(),
  minutes: z.number().int().min(5).max(1440).nullable(),
  eventRef: z.string().min(1).max(100).nullable(),
});
export type AssistantRequest = z.infer<typeof AssistantRequestSchema>;

/** A day before today only makes sense for the week recap; the schema can't know today, so this does. */
export function whenIsAllowed(request: AssistantRequest, today: LocalDate): boolean {
  const day = request.when?.day ?? null;
  return day === null || day >= today || request.intent === "week_recap";
}
