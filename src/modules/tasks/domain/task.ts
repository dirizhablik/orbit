import { z } from "zod";
import {
  CommitmentIdSchema,
  DomainError,
  DurationMinutesSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  NotesSchema,
  OwnedEntityFields,
  PrioritySchema,
  TaskIdSchema,
  TitleSchema,
  TimeZoneIdSchema,
  type Instant,
} from "@/modules/shared/domain";

export const TaskStatusSchema = z.enum(["todo", "in_progress", "blocked", "done", "cancelled"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/**
 * A task deadline is *when it is due*, distinct from any scheduled work
 * session (see TimeBlock). Deadlines are either a precise instant or a whole
 * local date ("due Friday"), which is resolved in the user's zone.
 */
export const TaskDeadlineSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("instant"), at: InstantSchema }),
  z.object({ kind: z.literal("date"), date: LocalDateSchema, timeZone: TimeZoneIdSchema }),
]);
export type TaskDeadline = z.infer<typeof TaskDeadlineSchema>;

export const TaskSchema = z
  .object({
    id: TaskIdSchema,
    ...OwnedEntityFields,
    title: TitleSchema,
    notes: NotesSchema.nullable(),
    status: TaskStatusSchema,
    priority: PrioritySchema,
    deadline: TaskDeadlineSchema.nullable(),
    estimatedMinutes: DurationMinutesSchema.nullable(),
    /** Effort already spent; remaining effort is derived, never stored. */
    spentMinutes: DurationMinutesSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    commitmentId: CommitmentIdSchema.nullable(),
    /**
     * Parent task for a subtask. A task can't be its own parent (checked below).
     * Keeping subtasks one level deep needs the parent record, so the
     * create/update use case must enforce it when it exists (planned, M2).
     */
    parentTaskId: TaskIdSchema.nullable(),
    completedAt: InstantSchema.nullable(),
  })
  .refine((t) => (t.status === "done") === (t.completedAt !== null), {
    message: "completedAt must be set exactly when status is done",
    path: ["completedAt"],
  })
  .refine((t) => t.parentTaskId !== t.id, {
    message: "A task cannot be its own parent",
    path: ["parentTaskId"],
  });
export type Task = z.infer<typeof TaskSchema>;

const ALLOWED_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  todo: ["in_progress", "blocked", "done", "cancelled"],
  in_progress: ["todo", "blocked", "done", "cancelled"],
  blocked: ["todo", "in_progress", "cancelled"],
  done: ["todo"],
  cancelled: ["todo"],
};

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Pure state transition. Keeps `completedAt` consistent with `status`:
 * set when entering `done`, cleared when leaving it.
 */
export function transitionTask(task: Task, to: TaskStatus, now: Instant): Task {
  if (!canTransitionTask(task.status, to)) {
    throw new DomainError(
      "invalid_transition",
      `Task cannot move from "${task.status}" to "${to}"`,
    );
  }
  return {
    ...task,
    status: to,
    completedAt: to === "done" ? now : null,
    updatedAt: now,
  };
}

/** Remaining estimated effort in minutes, or null when the task has no estimate. */
export function remainingMinutes(
  task: Pick<Task, "estimatedMinutes" | "spentMinutes">,
): number | null {
  if (task.estimatedMinutes === null) return null;
  return Math.max(0, task.estimatedMinutes - task.spentMinutes);
}

export function isOpenTask(task: Pick<Task, "status">): boolean {
  return task.status !== "done" && task.status !== "cancelled";
}
