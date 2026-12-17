"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { answerRoutineSuggestion, saveRoutine } from "@/modules/basics/application";
import type { Routine } from "@/modules/basics/domain";
import { DomainError, InstantSchema } from "@/modules/shared/domain";
import type { ActionResult } from "../event-action";
import { deps } from "../data";

/** Errors become `{ ok: false }`; the log carries the code, never the values. */
export async function saveRoutineAction(
  input: unknown,
): Promise<ActionResult<{ routine: Routine }>> {
  try {
    const routine = await saveRoutine(await getActor(), input, await deps());
    revalidatePath("/", "layout"); // every page's basics re-plan from the routine
    return { ok: true, savedAt: Date.now(), routine };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn("routine.save_failed", { code: error.code });
    return { ok: false };
  }
}

/** "Make it usual" or "Not now" on an "Orbit noticed" suggestion; shared by Settings and Today. */
export async function answerRoutineSuggestionAction(input: unknown): Promise<ActionResult<object>> {
  try {
    await answerRoutineSuggestion(
      await getActor(),
      input,
      await deps(),
      InstantSchema.parse(new Date().toISOString()),
    );
    revalidatePath("/", "layout"); // the routine re-plans every page's basics
    return { ok: true, savedAt: Date.now() };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn("routine.answer_failed", { code: error.code });
    return { ok: false };
  }
}
