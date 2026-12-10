import { z } from "zod";
import {
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  PersonIdSchema,
  TitleSchema,
} from "@/modules/shared/domain";

/** Someone to keep seeing: how often (in days) and when you last did. */
export const PersonSchema = z.object({
  id: PersonIdSchema,
  lifeAreaId: LifeAreaIdSchema,
  name: TitleSchema,
  everyDays: z.number().int().min(1).max(90),
  lastSeenOn: LocalDateSchema.nullable(),
  createdAt: InstantSchema,
});
export type Person = z.infer<typeof PersonSchema>;
