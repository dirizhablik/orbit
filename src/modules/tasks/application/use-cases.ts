import { z } from "zod";
import { requireActor } from "@/modules/shared/application";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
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
const AddSchema = z.object({ text: z.string().trim().min(1).max(500) });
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

/** Only an Orbit task with no block can be deleted (unschedule it first). */
const deletable = (task: Task) => task.source === "orbit" && task.block === null;

export async function addTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps,
  now: Instant,
): Promise<{ id: TaskId; title: string; undo: TaskUndo }> {
  const { userId } = requireActor(actor);
  const { text } = parse(AddSchema, input, "task");
  const defaults = taskFromText(text, await deps.areas.list(userId));
  const id = deps.tasks.newId();
  await deps.tasks.insert(userId, {
    ...defaults,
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
  // Canvas owns the title and the due date; a sync would overwrite them.
  if (task.source === "canvas" && (patch.title !== undefined || patch.due !== undefined)) {
    throw invalid("Canvas owns this task's title and due date");
  }
  if (patch.lifeAreaId) {
    const areas = await deps.areas.list(userId);
    if (!areas.some((a) => a.id === patch.lifeAreaId && a.archivedAt === null)) {
      throw invalid("Unknown area");
    }
  }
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

export async function undoTask(actor: Actor | null, input: unknown, deps: TaskDeps): Promise<void> {
  const { userId } = requireActor(actor);
  const undo = parse(TaskUndoSchema, input, "undo");
  if (undo.kind === "task_restore") {
    await deps.tasks.insert(userId, { ...undo.task, source: "orbit" });
    return;
  }
  const task = await load(userId, undo.taskId, deps);
  if (undo.kind === "task_delete") {
    if (!deletable(task)) throw invalid("This task can't be deleted");
    await deps.tasks.remove(userId, undo.taskId);
  } else if (undo.kind === "task_patch") {
    await deps.tasks.update(userId, undo.taskId, undo.fields);
  } else {
    await deps.tasks.update(userId, undo.taskId, {
      status: undo.status,
      completedAt: undo.completedAt,
    });
  }
}
