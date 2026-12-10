"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { renamePlace, setHome, setWalkMinutes } from "@/modules/basics/application";
import { DomainError } from "@/modules/shared/domain";
import type { ActionResult } from "../event-action";
import { deps } from "../data";

/** Errors become `{ ok: false }`; the log carries the code, never the place text. */
async function run(
  event: string,
  job: (
    actor: Awaited<ReturnType<typeof getActor>>,
    d: Awaited<ReturnType<typeof deps>>,
  ) => Promise<void>,
): Promise<ActionResult<object>> {
  try {
    await job(await getActor(), await deps());
    revalidatePath("/", "layout"); // leave times on every page use the places and walks
    return { ok: true, savedAt: Date.now() };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn(event, { code: error.code });
    return { ok: false };
  }
}

export async function renamePlaceAction(input: unknown): Promise<ActionResult<object>> {
  return run("places.rename_failed", (a, d) => renamePlace(a, input, d));
}

export async function setHomeAction(input: unknown): Promise<ActionResult<object>> {
  return run("places.home_failed", (a, d) => setHome(a, input, d));
}

export async function setWalkMinutesAction(input: unknown): Promise<ActionResult<object>> {
  return run("places.walk_failed", (a, d) => setWalkMinutes(a, input, d));
}
