"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import {
  eatMeal,
  moveMeal,
  moveSleep,
  resetMeal,
  resetSleep,
  skipMeal,
  undoMeal,
  undoSleep,
  type MealUndo,
  type SleepUndo,
} from "@/modules/basics/application";
import { DomainError } from "@/modules/shared/domain";
import type { ActionResult } from "./event-action";
import { deps } from "./data";

/** Errors become `{ ok: false }`; the log carries the action and code, never dates or times. */
async function run<T extends object>(
  name: string,
  work: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const result = await work();
    revalidatePath("/", "layout"); // Today, Week and the add bar all plan around meals
    return { ok: true, savedAt: Date.now(), ...result };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn(`basics.${name}_failed`, { code: error.code });
    return { ok: false };
  }
}

type Change = { undo: MealUndo };

export async function skipMealAction(input: unknown): Promise<ActionResult<Change>> {
  return run("skip", async () => skipMeal(await getActor(), input, await deps()));
}
export async function eatMealAction(input: unknown): Promise<ActionResult<Change>> {
  return run("eat", async () => eatMeal(await getActor(), input, await deps()));
}
export async function moveMealAction(input: unknown): Promise<ActionResult<Change>> {
  return run("move", async () => moveMeal(await getActor(), input, await deps()));
}
export async function resetMealAction(input: unknown): Promise<ActionResult<Change>> {
  return run("reset", async () => resetMeal(await getActor(), input, await deps()));
}
export async function undoMealAction(input: unknown): Promise<ActionResult<object>> {
  return run("undo", async () => {
    await undoMeal(await getActor(), input, await deps());
    return {};
  });
}

export async function moveSleepAction(input: unknown): Promise<ActionResult<{ undo: SleepUndo }>> {
  return run("move_sleep", async () => moveSleep(await getActor(), input, await deps()));
}
export async function resetSleepAction(input: unknown): Promise<ActionResult<{ undo: SleepUndo }>> {
  return run("reset_sleep", async () => resetSleep(await getActor(), input, await deps()));
}
export async function undoSleepAction(input: unknown): Promise<ActionResult<object>> {
  return run("undo_sleep", async () => {
    await undoSleep(await getActor(), input, await deps());
    return {};
  });
}
