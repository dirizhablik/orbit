import { z } from "zod";
import {
  InstantRangeSchema,
  LifeAreaIdSchema,
  OwnedEntityFields,
  ProtectedTimeIdSchema,
  TimeZoneIdSchema,
  TitleSchema,
  WeeklyWindowSchema,
} from "@/modules/shared/domain";

/**
 * Time that suggested work must not use: rest, relationships, sleep. Either a
 * one-off range or a weekly wall-clock rule in an explicit zone.
 */
export const ProtectedTimeRuleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), range: InstantRangeSchema }),
  z.object({ kind: z.literal("weekly"), window: WeeklyWindowSchema, timeZone: TimeZoneIdSchema }),
]);
export type ProtectedTimeRule = z.infer<typeof ProtectedTimeRuleSchema>;

export const ProtectedTimeSchema = z.object({
  id: ProtectedTimeIdSchema,
  ...OwnedEntityFields,
  label: TitleSchema,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  rule: ProtectedTimeRuleSchema,
  /** `hard`: never suggest work. `soft`: suggest only with an explicit warning. */
  strength: z.enum(["hard", "soft"]),
});
export type ProtectedTime = z.infer<typeof ProtectedTimeSchema>;
