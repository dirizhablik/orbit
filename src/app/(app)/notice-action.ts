"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { dismissNotice, logSuggestion } from "@/modules/basics/application";
import { DomainError } from "@/modules/shared/domain";
import type { ActionResult } from "./event-action";
import { deps } from "./data";

/** Errors become `{ ok: false }`; the log carries the action and code, never ids, titles or text. */
async function run(name: string, work: () => Promise<void>): Promise<ActionResult<object>> {
  try {
    await work();
    return { ok: true, savedAt: Date.now() };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    logger().warn(`notices.${name}_failed`, { code: error.code });
    return { ok: false };
  }
}

/** "Not now" or "Got it": the notice stays gone for that day. */
export async function dismissNoticeAction(input: unknown): Promise<ActionResult<object>> {
  return run("dismiss", async () => {
    await dismissNotice(await getActor(), input, await deps());
    revalidatePath("/"); // Today reads the day's dismissals
  });
}

/** Never blocks a fix: the browser ignores the result, and a failure only leaves its code here. */
export async function logSuggestionAction(input: unknown): Promise<ActionResult<object>> {
  return run("log", async () => logSuggestion(await getActor(), input, await deps()));
}
