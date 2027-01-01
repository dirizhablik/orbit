import { z } from "zod";
import type { Instant } from "@/modules/shared/domain";

const Card = z.object({ label: z.string().max(300), detail: z.string().max(500).nullable() });
const Misfit = z.object({ title: z.string().max(300), why: z.string().max(500) });
const Plan = z.object({
  name: z.string().max(40).nullable(),
  cards: z.array(Card).max(100),
  misfits: z.array(Misfit).max(100),
});

/** What is saved of an answer: its text and plans as data, never the tap previews. */
export const SavedAnswerSchema = z.object({
  ai: z.boolean(),
  lines: z.array(z.string().max(2000)).max(200),
  note: z.string().max(300).nullable(),
  asks: z.boolean(),
  plans: z.array(Plan).min(1).max(3),
});
export type SavedAnswer = z.infer<typeof SavedAnswerSchema>;

export type ChatTurn = { id: string; question: string; answer: SavedAnswer; createdAt: Instant };
