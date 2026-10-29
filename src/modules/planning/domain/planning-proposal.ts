import { z } from "zod";
import {
  DomainError,
  END_AFTER_START,
  endsAfterStart,
  EventIdSchema,
  InstantSchema,
  OwnedEntityFields,
  PlanningProposalIdSchema,
  TaskIdSchema,
  TimeBlockIdSchema,
  type Instant,
} from "@/modules/shared/domain";
import { TimeBlockSubjectSchema } from "./time-block";

/**
 * A planning proposal is a *recommendation*, stored separately from the
 * schedule it would change (docs/adr/0005-proposals-separate-from-schedule.md).
 * Nothing in a proposal takes effect until the user approves it, and applying
 * an approved proposal is a distinct, idempotent application step.
 */
export const ProposedChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create_time_block"),
      subject: TimeBlockSubjectSchema,
      start: InstantSchema,
      end: InstantSchema,
    })
    .refine(endsAfterStart, END_AFTER_START),
  z
    .object({
      kind: z.literal("move_time_block"),
      timeBlockId: TimeBlockIdSchema,
      start: InstantSchema,
      end: InstantSchema,
    })
    .refine(endsAfterStart, END_AFTER_START),
  z.object({ kind: z.literal("remove_time_block"), timeBlockId: TimeBlockIdSchema }),
  z.object({
    kind: z.literal("flag_conflict"),
    eventIds: z.array(EventIdSchema).min(2),
  }),
  z.object({ kind: z.literal("defer_task"), taskId: TaskIdSchema }),
]);
export type ProposedChange = z.infer<typeof ProposedChangeSchema>;

/** A human-readable reason with a machine-readable code, so the UI can explain itself. */
export const ProposalReasonSchema = z.object({
  code: z.string().min(1).max(64),
  message: z.string().min(1).max(500),
});

export const ProposalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
  "superseded",
  "applied",
]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

const DECIDED: readonly ProposalStatus[] = ["approved", "rejected", "applied"];

export const PlanningProposalSchema = z
  .object({
    id: PlanningProposalIdSchema,
    ...OwnedEntityFields,
    status: ProposalStatusSchema,
    changes: z.array(ProposedChangeSchema).min(1).max(100),
    reasons: z.array(ProposalReasonSchema).min(1).max(20),
    /** 0–1. Low confidence must be surfaced to the user, never hidden. */
    confidence: z.number().min(0).max(1),
    /** Identifies the planner version that produced the proposal, for auditability. */
    generatedBy: z.string().min(1).max(64),
    expiresAt: InstantSchema,
    decidedAt: InstantSchema.nullable(),
    appliedAt: InstantSchema.nullable(),
  })
  // Timestamps must agree with the status, the same way TaskSchema ties completedAt to "done".
  .refine((p) => DECIDED.includes(p.status) === (p.decidedAt !== null), {
    message: "decidedAt must be set exactly when the proposal has been decided",
    path: ["decidedAt"],
  })
  .refine((p) => (p.status === "applied") === (p.appliedAt !== null), {
    message: "appliedAt must be set exactly when status is applied",
    path: ["appliedAt"],
  });
export type PlanningProposal = z.infer<typeof PlanningProposalSchema>;

const TRANSITIONS: Readonly<Record<ProposalStatus, readonly ProposalStatus[]>> = {
  pending: ["approved", "rejected", "expired", "superseded"],
  approved: ["applied"],
  rejected: [],
  expired: [],
  superseded: [],
  applied: [],
};

export function canTransitionProposal(from: ProposalStatus, to: ProposalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * Records the user's decision. Expired proposals cannot be approved, because
 * the schedule they were computed against may have changed, but they can
 * still be rejected so the user can always dismiss them.
 */
export function decideProposal(
  proposal: PlanningProposal,
  decision: "approved" | "rejected",
  now: Instant,
): PlanningProposal {
  if (
    decision === "approved" &&
    proposal.status === "pending" &&
    Date.parse(now) >= Date.parse(proposal.expiresAt)
  ) {
    throw new DomainError("invalid_transition", "Proposal has expired and must be regenerated");
  }
  if (!canTransitionProposal(proposal.status, decision)) {
    throw new DomainError(
      "invalid_transition",
      `Proposal cannot move from "${proposal.status}" to "${decision}"`,
    );
  }
  return { ...proposal, status: decision, decidedAt: now, updatedAt: now };
}

/**
 * Marks an approved proposal as applied. Idempotent: re-applying an applied
 * proposal (e.g. a retry after a partial failure) returns it unchanged.
 */
export function markProposalApplied(proposal: PlanningProposal, now: Instant): PlanningProposal {
  if (proposal.status === "applied") return proposal;
  if (!canTransitionProposal(proposal.status, "applied")) {
    throw new DomainError("invalid_transition", "Only approved proposals can be applied");
  }
  return { ...proposal, status: "applied", appliedAt: now, updatedAt: now };
}
