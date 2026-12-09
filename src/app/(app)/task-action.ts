"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  TaskIdSchema,
  canonicalInstant,
  type EventId,
  type TaskId,
} from "@/modules/shared/domain";
import { scheduleTask } from "@/modules/tasks/application/schedule";
import type { Undo } from "@/modules/events/domain";
import {
  addTask,
  deleteTask,
  setTaskDone,
  undoTask,
  updateTask,
} from "@/modules/tasks/application/use-cases";
import type { TaskUndo } from "@/modules/tasks/domain";
import type { ActionResult } from "./event-action";
import { deps } from "./data";

type Deps = Awaited<ReturnType<typeof deps>>;

export async function addTaskAction(
  input: unknown,
): Promise<ActionResult<{ id: TaskId; title: string; undo: TaskUndo }>> {
  return run("add", input, (actor, d) => addTask(actor, input, d, canonicalInstant(Date.now())));
}

export async function updateTaskAction(input: unknown): Promise<ActionResult<{ undo: TaskUndo }>> {
  return run("update", input, (actor, d) => updateTask(actor, input, d));
}

export async function setTaskDoneAction(input: unknown): Promise<ActionResult<{ undo: TaskUndo }>> {
  return run("set_done", input, (actor, d) =>
    setTaskDone(actor, input, d, canonicalInstant(Date.now())),
  );
}

export async function deleteTaskAction(input: unknown): Promise<ActionResult<{ undo: TaskUndo }>> {
  return run("delete", input, (actor, d) => deleteTask(actor, input, d));
}

export async function scheduleTaskAction(
  input: unknown,
): Promise<ActionResult<{ id: EventId; undo: Undo }>> {
  return run("schedule", input, (actor, d) =>
    scheduleTask(actor, input, d, canonicalInstant(Date.now())),
  );
}

export async function undoTaskAction(input: unknown): Promise<ActionResult<object>> {
  return run("undo", input, async (actor, d) => {
    await undoTask(actor, input, d);
    return {};
  });
}

/** Every error becomes `{ ok: false }`; the log carries ids and the code, never the input. */
async function run<T extends object>(
  op: string,
  input: unknown,
  operation: (actor: Actor | null, d: Deps) => Promise<T>,
): Promise<ActionResult<T>> {
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    const result = await operation(actor, await deps());
    const savedAt = Date.now();
    revalidatePath("/", "layout");
    return { ok: true, savedAt, ...result };
  } catch (error) {
    const taskId = taskIdOf(input);
    logger().warn(`tasks.${op}_failed`, {
      userId: actor?.userId,
      ...(taskId && { taskId }),
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return { ok: false };
  }
}

/** The task id an input names (or an undo's), only when it is a uuid. */
function taskIdOf(input: unknown): TaskId | undefined {
  const i = input as { taskId?: unknown; task?: { id?: unknown } } | null;
  for (const candidate of [i?.taskId, i?.task?.id]) {
    const parsed = TaskIdSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}
