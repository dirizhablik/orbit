import { z } from "zod";
import { ChecklistItemIdSchema, LifeAreaIdSchema } from "@/modules/shared/domain";

export const ChecklistTextSchema = z.string().trim().min(1).max(500);

export const ChecklistItemSchema = z.object({
  id: ChecklistItemIdSchema,
  lifeAreaId: LifeAreaIdSchema,
  text: ChecklistTextSchema,
  done: z.boolean(),
  sortOrder: z.number().int().min(0),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;
