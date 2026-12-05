import { z } from "zod";
import {
  DurationMinutesSchema,
  LifeAreaIdSchema,
  OwnedEntityFields,
  TimeZoneIdSchema,
  WeeklyWindowSchema,
} from "@/modules/shared/domain";

/** One record per user: the knobs the deterministic planner respects. */
export const PlanningPreferenceSchema = z
  .object({
    ...OwnedEntityFields,
    timeZone: TimeZoneIdSchema,
    workingWindows: z.array(WeeklyWindowSchema).max(21),
    bufferMinutes: DurationMinutesSchema.max(240),
    minSessionMinutes: DurationMinutesSchema.min(5).max(480),
    maxSessionMinutes: DurationMinutesSchema.min(5).max(480),
    /** Ceiling on planned focused work per day, protecting against overload. */
    maxPlannedMinutesPerDay: DurationMinutesSchema.max(24 * 60),
    /** Per-area weight overrides (0–10); absent areas use LifeArea.weight. */
    lifeAreaWeights: z.record(LifeAreaIdSchema, z.number().int().min(0).max(10)),
  })
  .refine((p) => p.minSessionMinutes <= p.maxSessionMinutes, {
    message: "minSessionMinutes cannot exceed maxSessionMinutes",
    path: ["maxSessionMinutes"],
  });
export type PlanningPreference = z.infer<typeof PlanningPreferenceSchema>;
