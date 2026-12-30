import { z } from "zod";
import { LocalDateSchema } from "@/modules/shared/domain";

/** A wall time in the profile's zone, "YYYY-MM-DD HH:MM", on a real date. */
const LocalWall = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/)
  .refine((s) => LocalDateSchema.safeParse(s.slice(0, 10)).success, "Not a date");
const Title = (max: number) => z.string().trim().min(1).max(max);
const AreaName = z.string().min(1).max(100);

/** One change the AI proposes; ids are the snapshot's ("e1", "t1"). */
export const AiProposalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("add_event"),
    title: Title(200),
    start: LocalWall,
    end: LocalWall,
    area: AreaName.nullable(),
  }),
  z.object({ kind: z.literal("move_event"), event: z.string(), start: LocalWall, end: LocalWall }),
  z.object({ kind: z.literal("skip_event"), event: z.string(), followUp: Title(200).nullable() }),
  z.object({ kind: z.literal("schedule_task"), task: z.string(), start: LocalWall }),
  z.object({ kind: z.literal("add_task"), title: Title(200), area: z.string().nullable() }),
  z.object({
    kind: z.literal("start_habit"),
    title: Title(100),
    area: AreaName,
    timesPerWeek: z.number().int().min(1).max(14),
  }),
]);
export type AiProposal = z.infer<typeof AiProposalSchema>;

/** The AI's reply; each proposal is parsed on its own (checkProposals), so one bad one sinks none. */
export const AiReplySchema = z.object({
  message: z.string().trim().min(1).max(2000),
  asks: z.boolean(),
  proposals: z.array(z.unknown()).max(50),
});
export type AiReply = z.infer<typeof AiReplySchema>;
