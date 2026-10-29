import { z } from "zod";

/**
 * Branded UUID identifiers. Brands prevent accidentally passing, for example,
 * a TaskId where a UserId is expected. They exist only at the type level.
 */
const uuid = z.uuid();

export const UserIdSchema = uuid.brand<"UserId">();
export const LifeAreaIdSchema = uuid.brand<"LifeAreaId">();
export const CommitmentIdSchema = uuid.brand<"CommitmentId">();
export const TaskIdSchema = uuid.brand<"TaskId">();
export const EventIdSchema = uuid.brand<"EventId">();
export const GoalIdSchema = uuid.brand<"GoalId">();
export const RoutineIdSchema = uuid.brand<"RoutineId">();
export const TimeBlockIdSchema = uuid.brand<"TimeBlockId">();
export const ProtectedTimeIdSchema = uuid.brand<"ProtectedTimeId">();
export const PlanningProposalIdSchema = uuid.brand<"PlanningProposalId">();
export const CalendarConnectionIdSchema = uuid.brand<"CalendarConnectionId">();
export const ResourceIdSchema = uuid.brand<"ResourceId">();

export type UserId = z.infer<typeof UserIdSchema>;
export type LifeAreaId = z.infer<typeof LifeAreaIdSchema>;
export type CommitmentId = z.infer<typeof CommitmentIdSchema>;
export type TaskId = z.infer<typeof TaskIdSchema>;
export type EventId = z.infer<typeof EventIdSchema>;
export type GoalId = z.infer<typeof GoalIdSchema>;
export type RoutineId = z.infer<typeof RoutineIdSchema>;
export type TimeBlockId = z.infer<typeof TimeBlockIdSchema>;
export type ProtectedTimeId = z.infer<typeof ProtectedTimeIdSchema>;
export type PlanningProposalId = z.infer<typeof PlanningProposalIdSchema>;
export type CalendarConnectionId = z.infer<typeof CalendarConnectionIdSchema>;
export type ResourceId = z.infer<typeof ResourceIdSchema>;
