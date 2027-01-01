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

const WEEK_MS = 7 * 86_400_000;
const HISTORY_MAX = 20;
const ORBIT_TEXT_MAX = 2000;
/** Stands in for a built-in answer, whose text can name People and when they were last seen. */
const BUILT_IN_TURN = "(Orbit's built-in answer)";

/**
 * What the AI is told of the chat: turns from the last 7 days, oldest first, each as the question
 * then Orbit's answer. Only the AI's own answers go back as text: they were made from what it was
 * sent. Empty texts are skipped; the newest 20 messages stay.
 */
export function aiHistory(
  turns: readonly ChatTurn[],
  now: Instant,
): { who: "you" | "orbit"; text: string }[] {
  const since = Date.parse(now) - WEEK_MS;
  return turns
    .filter((t) => Date.parse(t.createdAt) > since)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .flatMap((t) => [
      { who: "you" as const, text: t.question },
      {
        who: "orbit" as const,
        text: t.answer.ai ? t.answer.lines.join("\n").slice(0, ORBIT_TEXT_MAX) : BUILT_IN_TURN,
      },
    ])
    .filter((m) => m.text.trim() !== "")
    .slice(-HISTORY_MAX);
}
