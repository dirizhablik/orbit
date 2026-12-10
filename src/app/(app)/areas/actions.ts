"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import {
  createHabit,
  deleteHabit,
  toggleCheckoff,
  updateHabit,
} from "@/modules/habits/application";
import type { Habit } from "@/modules/habits/domain";
import {
  archiveLifeArea,
  createLifeArea,
  updateLifeArea,
} from "@/modules/life-areas/application/use-cases";
import type { LifeArea } from "@/modules/life-areas/domain";
import { canonicalInstant, DomainError } from "@/modules/shared/domain";
import type { ActionResult } from "../event-action";
import { deps } from "../data";

/** Errors become `{ ok: false }`; the log carries the code, never the area name. */
async function run<T extends object>(
  event: string,
  job: (
    actor: Awaited<ReturnType<typeof getActor>>,
    d: Awaited<ReturnType<typeof deps>>,
  ) => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const result = await job(await getActor(), await deps());
    revalidatePath("/areas");
    return { ok: true, savedAt: Date.now(), ...result };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn(event, { code: error.code });
    return { ok: false };
  }
}

export async function createAreaAction(input: unknown): Promise<ActionResult<{ area: LifeArea }>> {
  return run("areas.create_failed", async (a, d) => ({
    area: await createLifeArea(a, input, d, canonicalInstant(Date.now())),
  }));
}

export async function updateAreaAction(input: unknown): Promise<ActionResult<object>> {
  return run("areas.update_failed", async (a, d) => {
    await updateLifeArea(a, input, d);
    return {};
  });
}

export async function archiveAreaAction(input: unknown): Promise<ActionResult<object>> {
  return run("areas.archive_failed", async (a, d) => {
    await archiveLifeArea(a, input, d, canonicalInstant(Date.now()));
    return {};
  });
}

export async function createHabitAction(input: unknown): Promise<ActionResult<{ habit: Habit }>> {
  return run("habits.create_failed", async (a, d) => ({
    habit: await createHabit(a, input, d, canonicalInstant(Date.now())),
  }));
}

export async function updateHabitAction(input: unknown): Promise<ActionResult<object>> {
  return run("habits.update_failed", async (a, d) => {
    await updateHabit(a, input, d);
    return {};
  });
}

export async function deleteHabitAction(input: unknown): Promise<ActionResult<object>> {
  return run("habits.delete_failed", async (a, d) => {
    await deleteHabit(a, input, d);
    return {};
  });
}

export async function toggleCheckoffAction(
  input: unknown,
): Promise<ActionResult<{ checked: boolean }>> {
  return run("habits.checkoff_failed", (a, d) => toggleCheckoff(a, input, Date.now(), d));
}
