import { z } from "zod";
import type { EventEditRepository } from "@/modules/events/application/ports";
import { requireActor, requireOwned } from "@/modules/shared/application";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  LifeAreaIdSchema,
  TaskIdSchema,
  type Instant,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import {
  TaskPatchSchema,
  TaskUndoSchema,
  taskFromText,
  type Task,
  type TaskFields,
  type TaskUndo,
} from "../domain";
import type { TaskDeps } from "./task-repository";

const invalid = (message: string) => new DomainError("validation_failed", message);
/** `lifeAreaId`: a given area (an Ask Orbit follow-up's event's), else the text's guess. */
const AddSchema = z.object({
  text: z.string().trim().min(1).max(500),
  lifeAreaId: LifeAreaIdSchema.nullable().optional(),
});
const IdSchema = z.object({ taskId: TaskIdSchema });
const UpdateSchema = z.object({ taskId: TaskIdSchema, patch: TaskPatchSchema });
const DoneSchema = z.object({ taskId: TaskIdSchema, done: z.boolean() });

function parse<S extends z.ZodType>(schema: S, input: unknown, what: string): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid(`Invalid ${what}`);
  return parsed.data;
}

/** The repository is scoped by owner, so another user's task reads as missing. */
async function load(userId: UserId, id: TaskId, deps: TaskDeps): Promise<Task> {
  const task = await deps.tasks.get(userId, id);
  if (task === null) throw new DomainError("not_found", "Task not found");
  return task;
}

/** Canvas owns the title and due date (a sync would overwrite them); an area must be the user's. */
async function checkChanges(
  userId: UserId,
  task: Task,
  changes: Partial<TaskFields>,
  allowArchived: boolean,
  deps: TaskDeps,
): Promise<void> {
  if (task.source === "canvas" && (changes.title !== undefined || changes.due !== undefined)) {
    throw invalid("Canvas owns this task's title and due date");
  }
  await checkArea(userId, changes.lifeAreaId, allowArchived, deps);
}

/** An Undo may bring back an archived area; a new choice may not. */
async function checkArea(
  userId: UserId,
  areaId: TaskFields["lifeAreaId"] | undefined,
  allowArchived: boolean,
  deps: TaskDeps,
): Promise<void> {
  if (!areaId) return;
  const areas = await deps.areas.list(userId);
  if (!areas.some((a) => a.id === areaId && (allowArchived || a.archivedAt === null))) {
    throw invalid("Unknown area");
  }
}

/** Only an Orbit task with no block can be deleted (unschedule it first). */
const deletable = (task: Task) => task.source === "orbit" && task.block === null;

export async function addTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps,
  now: Instant,
): Promise<{ id: TaskId; title: string; undo: TaskUndo }> {
  const { userId } = requireActor(actor);
  const { text, lifeAreaId } = parse(AddSchema, input, "task");
  const areas = await deps.areas.list(userId);
  const given = lifeAreaId ? areas.find((a) => a.id === lifeAreaId) : undefined;
  if (lifeAreaId && !given) throw invalid("Unknown area");
  const defaults = taskFromText(text, areas);
  const id = deps.tasks.newId();
  await deps.tasks.insert(userId, {
    ...defaults,
    // An archived area (an old event kept it) falls back to the guess, like no area.
    ...(given?.archivedAt === null && { lifeAreaId: given.id }),
    id,
    due: null,
    status: "todo",
    completedAt: null,
    source: "orbit",
    createdAt: now,
  });
  return { id, title: defaults.title, undo: { kind: "task_delete", taskId: id } };
}

export async function updateTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps,
): Promise<{ undo: TaskUndo }> {
  const { userId } = requireActor(actor);
  const { taskId, patch } = parse(UpdateSchema, input, "task update");
  const task = await load(userId, taskId, deps);
  await checkChanges(userId, task, patch, false, deps);
  const keys = (Object.keys(patch) as (keyof TaskFields)[]).filter((k) => patch[k] !== undefined);
  const old = Object.fromEntries(keys.map((k) => [k, task[k]])) as Partial<TaskFields>;
  await deps.tasks.update(userId, taskId, patch);
  return { undo: { kind: "task_patch", taskId, fields: old } };
}

export async function setTaskDone(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps,
  now: Instant,
): Promise<{ undo: TaskUndo }> {
  const { userId } = requireActor(actor);
  const { taskId, done } = parse(DoneSchema, input, "task");
  const task = await load(userId, taskId, deps);
  await deps.tasks.update(userId, taskId, {
    status: done ? "done" : "todo",
    completedAt: done ? now : null,
  });
  // shortcut: an in_progress or blocked task comes back as todo, since the Undo shape has no more states.
  const status = task.status === "done" ? "done" : "todo";
  return { undo: { kind: "task_status", taskId, status, completedAt: task.completedAt } };
}

export async function deleteTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps,
): Promise<{ undo: TaskUndo }> {
  const { userId } = requireActor(actor);
  const { taskId } = parse(IdSchema, input, "task");
  const task = await load(userId, taskId, deps);
  if (!deletable(task)) throw invalid("This task can't be deleted");
  await deps.tasks.remove(userId, taskId);
  const { id, title, lifeAreaId, estimateMinutes, due, status, completedAt, createdAt } = task;
  return {
    undo: {
      kind: "task_restore",
      task: { id, title, lifeAreaId, estimateMinutes, due, status, completedAt, createdAt },
    },
  };
}

export async function undoTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps & { events: Pick<EventEditRepository, "get" | "remove"> },
): Promise<void> {
  const owner = requireActor(actor);
  const { userId } = owner;
  const undo = parse(TaskUndoSchema, input, "undo");
  if (undo.kind === "task_add_scheduled") {
    const task = await load(userId, undo.taskId, deps);
    if (task.source !== "orbit") throw invalid("This task can't be deleted");
    const event = requireOwned(owner, await deps.events.get(undo.eventId));
    if (event.taskId !== task.id) throw new DomainError("not_found", "Resource not found");
    await deps.events.remove(userId, event.id);
    // With its block gone, the task takes the task_delete path.
    return undoTask(actor, { kind: "task_delete", taskId: task.id }, deps);
  }
  if (undo.kind === "task_restore") {
    await checkArea(userId, undo.task.lifeAreaId, true, deps);
    try {
      await deps.tasks.insert(userId, { ...undo.task, source: "orbit" });
    } catch (e) {
      // Don't tell a forged payload that the id exists.
      if (e instanceof DomainError && e.code === "conflict") throw invalid("Can't restore");
      throw e;
    }
    return;
  }
  const task = await load(userId, undo.taskId, deps);
  if (undo.kind === "task_delete") {
    if (!deletable(task)) throw invalid("This task can't be deleted");
    await deps.tasks.remove(userId, undo.taskId);
  } else if (undo.kind === "task_patch") {
    await checkChanges(userId, task, undo.fields, true, deps);
    await deps.tasks.update(userId, undo.taskId, undo.fields);
  } else {
    await deps.tasks.update(userId, undo.taskId, {
      status: undo.status,
      completedAt: undo.completedAt,
    });
  }
}
