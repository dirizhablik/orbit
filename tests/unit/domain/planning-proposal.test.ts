import { describe, expect, it } from "vitest";
import {
  PlanningProposalSchema,
  decideProposal,
  markProposalApplied,
  type PlanningProposal,
} from "@/modules/planning/domain";
import { DomainError } from "@/modules/shared/domain";
import { ALICE, instant } from "../fixtures";

function makeProposal(overrides: Partial<PlanningProposal> = {}): PlanningProposal {
  return PlanningProposalSchema.parse({
    id: "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
    ownerId: ALICE,
    createdAt: "2026-01-05T08:00:00Z",
    updatedAt: "2026-01-05T08:00:00Z",
    status: "pending",
    changes: [
      {
        kind: "create_time_block",
        subject: { kind: "task", taskId: "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f" },
        start: "2026-01-06T14:00:00Z",
        end: "2026-01-06T15:30:00Z",
      },
    ],
    reasons: [{ code: "deadline_soon", message: "Essay is due Friday and needs 90 more minutes." }],
    confidence: 0.8,
    generatedBy: "planner@0.1.0",
    expiresAt: "2026-01-06T08:00:00Z",
    decidedAt: null,
    appliedAt: null,
    ...overrides,
  });
}

describe("planning proposals", () => {
  it("requires at least one change and one reason", () => {
    expect(PlanningProposalSchema.safeParse({ ...makeProposal(), changes: [] }).success).toBe(
      false,
    );
    expect(PlanningProposalSchema.safeParse({ ...makeProposal(), reasons: [] }).success).toBe(
      false,
    );
  });

  it("records approval with a decision time", () => {
    const now = instant("2026-01-05T09:00:00Z");
    const approved = decideProposal(makeProposal(), "approved", now);
    expect(approved).toMatchObject({ status: "approved", decidedAt: now });
  });

  it("refuses to approve an expired proposal", () => {
    expect(() =>
      decideProposal(makeProposal(), "approved", instant("2026-01-06T08:00:00Z")),
    ).toThrow(DomainError);
  });

  it("requires timestamps to agree with the status", () => {
    const base = makeProposal();
    const at = "2026-01-05T09:00:00Z";
    expect(PlanningProposalSchema.safeParse({ ...base, appliedAt: at }).success).toBe(false);
    expect(PlanningProposalSchema.safeParse({ ...base, decidedAt: at }).success).toBe(false);
    expect(PlanningProposalSchema.safeParse({ ...base, status: "approved" }).success).toBe(false);
    expect(
      PlanningProposalSchema.safeParse({ ...base, status: "approved", decidedAt: at }).success,
    ).toBe(true);
  });

  it("rejects proposed time blocks that end before they start", () => {
    const [change] = makeProposal().changes;
    const inverted = { ...change, start: "2026-01-06T15:30:00Z", end: "2026-01-06T14:00:00Z" };
    expect(
      PlanningProposalSchema.safeParse({ ...makeProposal(), changes: [inverted] }).success,
    ).toBe(false);
  });

  it("still lets the user reject (dismiss) an expired proposal", () => {
    const later = instant("2026-01-07T08:00:00Z");
    expect(decideProposal(makeProposal(), "rejected", later).status).toBe("rejected");
  });

  it("cannot be decided twice or applied without approval", () => {
    const now = instant("2026-01-05T09:00:00Z");
    const rejected = decideProposal(makeProposal(), "rejected", now);
    expect(() => decideProposal(rejected, "approved", now)).toThrow(DomainError);
    expect(() => markProposalApplied(makeProposal(), now)).toThrow(DomainError);
  });

  it("applies idempotently: a retried apply returns the proposal unchanged", () => {
    const now = instant("2026-01-05T09:00:00Z");
    const applied = markProposalApplied(decideProposal(makeProposal(), "approved", now), now);
    expect(applied).toMatchObject({ status: "applied", appliedAt: now });
    expect(markProposalApplied(applied, instant("2026-01-05T10:00:00Z"))).toBe(applied);
  });
});
