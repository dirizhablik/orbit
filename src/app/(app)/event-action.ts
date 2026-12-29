"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { answerArea } from "@/modules/area-guess/application/use-cases";
import type { Actor } from "@/modules/shared/application";
import {
  createEvent,
  deleteEvent,
  undoEdit,
  updateEvent,
} from "@/modules/events/application/edit-events";
import type { Undo } from "@/modules/events/domain";
import { DomainError, EventIdSchema, type EventId } from "@/modules/shared/domain";
import { deps } from "./data";

/**
 * `savedAt` is the server's time after the write: a calendar read at or after it (`asOf` from
 * loadCalendar) has the change, so the client stops drawing it over the server's days.
 */
export type ActionResult<T> = ({ ok: true; savedAt: number } & T) | { ok: false };

export async function createEventAction(
  input: unknown,
): Promise<ActionResult<{ id: EventId; undo: Undo }>> {
  return run("create", input, (actor, d) => createEvent(actor, input, d));
}

export async function updateEventAction(input: unknown): Promise<ActionResult<{ undo: Undo }>> {
  return run("update", input, (actor, d) => updateEvent(actor, input, d));
}

export async function deleteEventAction(input: unknown): Promise<ActionResult<{ undo: Undo }>> {
  return run("delete", input, (actor, d) => deleteEvent(actor, input, d));
}

export async function undoEventAction(input: unknown): Promise<ActionResult<object>> {
  return run("undo", input, async (actor, d) => {
    await undoEdit(actor, input, d);
    return {};
  });
}

/**
 * The user sorts an event: `{ eventId, lifeAreaId, alsoLifeAreaIds }`, `lifeAreaId: null` for "no
 * area". Teaches Orbit the title and re-sorts the user's other unsorted events with it.
 */
export async function answerAreaAction(input: unknown): Promise<ActionResult<{ updated: number }>> {
  return run("answer_area", input, (actor, d) => answerArea(actor, input, d));
}

/** Every error becomes `{ ok: false }`; the log carries ids and the code, never the input. */
async function run<T extends object>(
  op: string,
  input: unknown,
  operation: (actor: Actor | null, d: Awaited<ReturnType<typeof deps>>) => Promise<T>,
): Promise<ActionResult<T>> {
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    const result = await operation(actor, await deps());
    const savedAt = Date.now();
    revalidatePath("/", "layout");
    return { ok: true, savedAt, ...result };
  } catch (error) {
    const eventId = eventIdOf(input);
    logger().warn(`events.${op}_failed`, {
      userId: actor?.userId,
      ...(eventId && { eventId }),
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return { ok: false };
  }
}

/** The event id an input names (a ref's id or series id, or an undo's), only when it is a uuid. */
function eventIdOf(input: unknown): EventId | undefined {
  const i = input as {
    target?: { id?: unknown; seriesId?: unknown };
    eventId?: unknown;
    event?: { id?: unknown };
  } | null;
  for (const candidate of [i?.target?.id, i?.target?.seriesId, i?.eventId, i?.event?.id]) {
    const parsed = EventIdSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}
