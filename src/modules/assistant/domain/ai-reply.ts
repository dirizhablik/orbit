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
    area: AreaName.nullable().default(null),
  }),
  z.object({ kind: z.literal("move_event"), event: z.string(), start: LocalWall, end: LocalWall }),
  z.object({
    kind: z.literal("skip_event"),
    event: z.string(),
    followUp: Title(200).nullable().default(null),
  }),
  z.object({ kind: z.literal("schedule_task"), task: z.string(), start: LocalWall }),
  z.object({
    kind: z.literal("add_task"),
    title: Title(200),
    area: z.string().nullable().default(null),
  }),
  z.object({
    kind: z.literal("start_habit"),
    title: Title(100),
    area: AreaName,
    timesPerWeek: z.number().int().min(1).max(14),
  }),
]);
export type AiProposal = z.infer<typeof AiProposalSchema>;

const MESSAGE_MAX = 2000;

/** At most 2000 characters, cut at the last line end in reach (mid-line only for one long line). */
function clip(message: string): string {
  if (message.length <= MESSAGE_MAX) return message;
  const end = message.slice(0, MESSAGE_MAX + 1).lastIndexOf("\n");
  return message.slice(0, end > 0 ? end : MESSAGE_MAX);
}

/**
 * The AI's reply. It forgives what models commonly get slightly wrong: a missing `asks` or
 * `proposals`, or a long message. Each proposal is parsed on its own, and only the first 50 are
 * checked (checkProposals), so one bad one sinks none.
 */
export const AiReplySchema = z.object({
  message: z.string().trim().min(1).transform(clip),
  asks: z.boolean().default(false),
  proposals: z.array(z.unknown()).default([]),
  /** Each plan is parsed alone by `plansOf`; a malformed list counts as none. */
  plans: z.array(z.unknown()).optional().catch(undefined),
});
export type AiReply = z.infer<typeof AiReplySchema>;

const PlanSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .transform((n) => n.slice(0, 40)),
  proposals: z.array(z.unknown()).default([]),
});
const MAX_PLANS = 3;

/**
 * The plans to check: two or three valid named plans are versions; one valid plan is just that
 * plan's proposals (no name); none is the top-level proposals. Invalid plans are dropped.
 */
export function plansOf(reply: AiReply): { name: string | null; proposals: unknown[] }[] {
  const valid = (reply.plans ?? [])
    .flatMap((plan) => {
      const r = PlanSchema.safeParse(plan);
      return r.success ? [r.data] : [];
    })
    .slice(0, MAX_PLANS);
  if (valid.length >= 2) return valid;
  return [{ name: null, proposals: valid[0]?.proposals ?? reply.proposals }];
}
