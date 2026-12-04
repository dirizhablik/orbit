# 0005. Planning proposals are separate from the schedule

- **Status:** Superseded by docs/superpowers/specs/2026-12-04-orbit-v1-design.md §6.2
- **Date:** 2026-10-29

## Context

User agency is a core principle: Orbit recommends and the user approves. If the planner wrote
time blocks directly, an engine bug or a stale computation could silently rearrange someone's
week, and there would be no record of why.

## Decision

- Recommendations are `PlanningProposal` records (`src/modules/planning/domain/planning-proposal.ts`)
  containing typed `changes`, human-readable `reasons`, a `confidence` value, `generatedBy`
  (planner version), and `expiresAt`.
- **State machine:** `pending → approved | rejected | expired | superseded`; `approved →
applied`. All other states are terminal. `decideProposal` refuses to approve once `now ≥
expiresAt`, because the schedule the proposal was computed against may have changed; rejecting
  (dismissing) an expired proposal is always allowed. Proposed time ranges must have `end > start`.
- **Applying** an approved proposal is a separate application step. `markProposalApplied` is
  idempotent (re-applying returns the proposal unchanged), and the use case must be too (a
  retry cannot create duplicate time blocks) and transactional, and it must re-validate that
  referenced records still exist and are still owned by the user.
- `TimeBlock`s are created only by explicit user action or by applying an approved proposal. The
  planner has no write access to the schedule.

## Alternatives considered

- **Direct writes with undo:** easier to build, but violates the approval principle and makes
  auditing hard.
- **Ephemeral (unstored) suggestions:** no audit trail, and approval cannot happen
  asynchronously.

## Consequences

- Extra storage and an apply step, in exchange for auditability, transparency, and safety.
- V2 AI planners emit the same proposal type, so the approval flow does not change.
