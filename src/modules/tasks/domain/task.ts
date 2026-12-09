import { z } from "zod";
import { resolveAreaId } from "@/modules/integrations/domain/areas";
import type { CalendarSource } from "@/modules/integrations/domain/calendar-connection";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  CalendarSourceIdSchema,
  EventIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TaskIdSchema,
  TimeZoneIdSchema,
  localMidnightInstant,
  type Instant,
  type LifeAreaId,
} from "@/modules/shared/domain";

export const TaskStatusSchema = z.enum(["todo", "in_progress", "blocked", "done", "cancelled"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/**
 * A task deadline is *when it is due*, distinct from any scheduled work
 * session. Deadlines are either a precise instant or a whole
 * local date ("due Friday"), which is resolved in the user's zone.
 */
export const TaskDeadlineSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("instant"), at: InstantSchema }),
  z.object({ kind: z.literal("date"), date: LocalDateSchema, timeZone: TimeZoneIdSchema }),
]);
export type TaskDeadline = z.infer<typeof TaskDeadlineSchema>;

/** The event that holds the task's time on the calendar (`events.task_id`). */
export const TaskBlockSchema = z.object({
  eventId: EventIdSchema,
  start: InstantSchema,
  end: InstantSchema,
});
export type TaskBlock = z.infer<typeof TaskBlockSchema>;

export const TaskTitleSchema = z.string().trim().min(1).max(500);

export const EstimateSchema = z.number().int().min(15).max(480).multipleOf(15);

export const TaskSchema = z.object({
  id: TaskIdSchema,
  title: z.string(),
  lifeAreaId: LifeAreaIdSchema.nullable(),
  estimateMinutes: EstimateSchema.nullable(),
  due: TaskDeadlineSchema.nullable(),
  status: TaskStatusSchema,
  completedAt: InstantSchema.nullable(),
  source: z.enum(["orbit", "canvas"]),
  calendarSourceId: CalendarSourceIdSchema.nullable(),
  externalId: z.string().nullable(),
  block: TaskBlockSchema.nullable(),
  createdAt: InstantSchema,
});
export type Task = z.infer<typeof TaskSchema>;

export const DEFAULT_TASK_MINUTES = 60;

export function taskLength(task: Pick<Task, "estimateMinutes">): number {
  return task.estimateMinutes ?? DEFAULT_TASK_MINUTES;
}

export function isOpenTask(task: Pick<Task, "status">): boolean {
  return task.status !== "done" && task.status !== "cancelled";
}

/** The block's start when the task is open and its block has already ended. */
export function missedStart(task: Task, now: Instant): Instant | null {
  const { block } = task;
  if (!isOpenTask(task) || block === null) return null;
  return Date.parse(block.end) <= Date.parse(now) ? block.start : null;
}

export function needsTime(task: Task, now: Instant): boolean {
  return isOpenTask(task) && (task.block === null || missedStart(task, now) !== null);
}

/** A date due counts as the end of that local day: the start of the next one in its zone. */
function dueMs(due: TaskDeadline): number {
  if (due.kind === "instant") return Date.parse(due.at);
  const next = new Date(`${due.date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return Date.parse(localMidnightInstant(next.toISOString().slice(0, 10), due.timeZone));
}

/** Whether the task's due has passed: a date due lasts its whole local day. */
export function pastDue(task: Pick<Task, "due">, now: Instant): boolean {
  return task.due !== null && dueMs(task.due) <= Date.parse(now);
}

/** Due soonest first; tasks without a due after them, newest first; ties by id. */
export function byUrgency(a: Task, b: Task): number {
  if (a.due && b.due) {
    const diff = dueMs(a.due) - dueMs(b.due);
    if (diff !== 0) return diff;
  } else if (a.due || b.due) {
    return a.due ? -1 : 1;
  } else {
    const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (diff !== 0) return diff;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Add-bar defaults: a capitalized title, an area from its keywords, 30 minutes for quick asks.
 * Also the add bar reader's no-match path (`readAddText` runs what is left of the text through it).
 */
export function taskFromText(
  text: string,
  areas: readonly LifeArea[],
): { title: string; lifeAreaId: LifeAreaId | null; estimateMinutes: 30 | 60 } {
  const trimmed = text.trim();
  const title = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return {
    title,
    lifeAreaId: resolveAreaId(title, { defaultLifeAreaId: null }, areas),
    estimateMinutes: /\b(call|email|text|reply)\b/i.test(title) ? 30 : 60,
  };
}

/** The stored area while it is still active, else the one the title and calendar suggest. */
export function taskAreaId(
  task: Task,
  source: Pick<CalendarSource, "defaultLifeAreaId"> | null,
  areas: readonly LifeArea[],
): LifeAreaId | null {
  const stored = areas.find((a) => a.id === task.lifeAreaId && a.archivedAt === null);
  if (stored) return stored.id;
  return resolveAreaId(task.title, source ?? { defaultLifeAreaId: null }, areas);
}

const DuePatchSchema = z.object({
  kind: z.literal("date"),
  date: LocalDateSchema,
  timeZone: TimeZoneIdSchema,
});

export const TaskPatchSchema = z
  .strictObject({
    title: TaskTitleSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    estimateMinutes: EstimateSchema,
    due: DuePatchSchema.nullable(),
  })
  .partial()
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "Nothing to change" });
export type TaskPatch = z.infer<typeof TaskPatchSchema>;

/** The stored shape of the patchable fields (what an Undo puts back). */
export const TaskFieldsSchema = z.strictObject({
  title: TaskTitleSchema,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  estimateMinutes: EstimateSchema.nullable(),
  due: TaskDeadlineSchema.nullable(),
});
export type TaskFields = z.infer<typeof TaskFieldsSchema>;

/** An Orbit task's own columns, enough to bring a deleted task back. */
/** Done exactly when it has a completion time. */
const consistent = (t: { status: string; completedAt: unknown }) =>
  (t.status === "done") === (t.completedAt !== null);
const INCONSISTENT = { message: "status and completedAt disagree" };

export const RestorableTaskSchema = z
  .strictObject({
    id: TaskIdSchema,
    title: TaskTitleSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    estimateMinutes: EstimateSchema.nullable(),
    due: TaskDeadlineSchema.nullable(),
    status: TaskStatusSchema,
    completedAt: InstantSchema.nullable(),
    createdAt: InstantSchema,
  })
  .refine(consistent, INCONSISTENT);
export type RestorableTask = z.infer<typeof RestorableTaskSchema>;

export const TaskUndoSchema = z.discriminatedUnion("kind", [
  z
    .strictObject({
      kind: z.literal("task_status"),
      taskId: TaskIdSchema,
      status: z.enum(["todo", "done"]),
      completedAt: InstantSchema.nullable(),
    })
    .refine(consistent, INCONSISTENT),
  z.strictObject({
    kind: z.literal("task_patch"),
    taskId: TaskIdSchema,
    fields: TaskFieldsSchema.partial(),
  }),
  z.strictObject({ kind: z.literal("task_delete"), taskId: TaskIdSchema }),
  z.strictObject({ kind: z.literal("task_restore"), task: RestorableTaskSchema }),
  /** An add-bar task with its block: deletes the block, then the task. */
  z.strictObject({
    kind: z.literal("task_add_scheduled"),
    taskId: TaskIdSchema,
    eventId: EventIdSchema,
  }),
]);
export type TaskUndo = z.infer<typeof TaskUndoSchema>;
