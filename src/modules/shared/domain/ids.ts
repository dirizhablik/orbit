import { z } from "zod";

/**
 * Branded UUID identifiers. Brands prevent accidentally passing, for example,
 * a TaskId where a UserId is expected. They exist only at the type level.
 */
const uuid = z.uuid();

export const UserIdSchema = uuid.brand<"UserId">();
export const LifeAreaIdSchema = uuid.brand<"LifeAreaId">();
export const TaskIdSchema = uuid.brand<"TaskId">();
export const EventIdSchema = uuid.brand<"EventId">();
export const GoalIdSchema = uuid.brand<"GoalId">();
export const HabitIdSchema = uuid.brand<"HabitId">();
export const PersonIdSchema = uuid.brand<"PersonId">();
export const ChecklistItemIdSchema = uuid.brand<"ChecklistItemId">();
export const ProtectedTimeIdSchema = uuid.brand<"ProtectedTimeId">();
export const CalendarConnectionIdSchema = uuid.brand<"CalendarConnectionId">();
export const CalendarSourceIdSchema = uuid.brand<"CalendarSourceId">();
export const PlaceIdSchema = uuid.brand<"PlaceId">();

export type UserId = z.infer<typeof UserIdSchema>;
export type LifeAreaId = z.infer<typeof LifeAreaIdSchema>;
export type TaskId = z.infer<typeof TaskIdSchema>;
export type EventId = z.infer<typeof EventIdSchema>;
export type GoalId = z.infer<typeof GoalIdSchema>;
export type HabitId = z.infer<typeof HabitIdSchema>;
export type PersonId = z.infer<typeof PersonIdSchema>;
export type ChecklistItemId = z.infer<typeof ChecklistItemIdSchema>;
export type ProtectedTimeId = z.infer<typeof ProtectedTimeIdSchema>;
export type CalendarConnectionId = z.infer<typeof CalendarConnectionIdSchema>;
export type CalendarSourceId = z.infer<typeof CalendarSourceIdSchema>;
export type PlaceId = z.infer<typeof PlaceIdSchema>;
