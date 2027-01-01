"use server";

import { z } from "zod";
import { getActor } from "@/infrastructure/auth/get-actor";
import { createOpenAICompatibleModel } from "@/infrastructure/ai/openai-compatible";
import { aiConfig } from "@/infrastructure/config/env-schema";
import { serverEnv } from "@/infrastructure/config/server-env";
import { logger } from "@/infrastructure/logging/server-logger";
import {
  ask,
  askChips,
  clearChat,
  loadChat,
  type AskAnswer,
} from "@/modules/assistant/application";
import { MAX_TAP_WRITES, type ChatTurn } from "@/modules/assistant/domain";
import type { Undo } from "@/modules/events/domain";
import type { Actor } from "@/modules/shared/application";
import {
  canonicalInstant,
  DomainError,
  InstantSchema,
  type HabitId,
} from "@/modules/shared/domain";
import type { TaskUndo } from "@/modules/tasks/domain";
import { createHabitAction, deleteHabitAction } from "./areas/actions";
import { deps, loadAssistantContext } from "./data";
import {
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
  type ActionResult,
} from "./event-action";
import { addTaskAction, scheduleTaskAction, undoTaskAction } from "./task-action";

/** How long the AI may take before the rules' answer stands. */
const AI_TIMEOUT_MS = 25_000;

const codeOf = (error: unknown) => (error instanceof DomainError ? error.code : "unexpected");

/**
 * Answers one question (or the free-time picker asked again). Logs the intent, how it was
 * answered, the counts and how long it took; never the question, the reply or anything from the
 * calendar.
 */
export async function askAction(
  input: unknown,
): Promise<{ ok: true; answer: AskAnswer; turnId: string | null } | { ok: false }> {
  const started = Date.now();
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    const userId = actor?.userId;
    const now = canonicalInstant(started);
    const config = aiConfig(serverEnv());
    const model =
      config &&
      createOpenAICompatibleModel({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        timeoutMs: AI_TIMEOUT_MS,
        onError: (code) => logger().warn("assistant.ai_failed", { userId, code }),
      });
    const d = await deps();
    const { answer, log, turnId } = await ask(
      actor,
      input,
      { ...d, model, context: () => loadAssistantContext(now) },
      now,
    );
    logger().info("assistant.answered", {
      userId,
      intent: answer.intent,
      outcome: log.outcome,
      plans: log.plans,
      proposalsSent: log.proposals.sent,
      proposalsValid: log.proposals.valid,
      proposalsDropped: log.proposals.dropped,
      snapshotEvents: log.snapshot.events,
      snapshotTasks: log.snapshot.tasks,
      ms: Date.now() - started,
    });
    return { ok: true, answer, turnId };
  } catch (error) {
    logger().warn("assistant.ask_failed", { userId: actor?.userId, code: codeOf(error) });
    return { ok: false };
  }
}

/** The sheet's suggestion chips (the party chip names one of the user's own events). */
export async function askChipsAction(): Promise<{ ok: true; chips: string[] } | { ok: false }> {
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    const now = canonicalInstant(Date.now());
    return { ok: true, chips: askChips(await loadAssistantContext(now)) };
  } catch (error) {
    logger().warn("assistant.chips_failed", { userId: actor?.userId, code: codeOf(error) });
    return { ok: false };
  }
}

const ChatPageSchema = z.object({ before: InstantSchema.optional() }).strict();

/** A page of the saved chat, oldest first; `before` asks for the page before that moment. */
export async function askChatAction(
  input: unknown,
): Promise<{ ok: true; turns: ChatTurn[]; more: boolean } | { ok: false }> {
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    const parsed = ChatPageSchema.safeParse(input);
    if (!parsed.success) throw new DomainError("validation_failed", "Invalid page");
    return { ok: true, ...(await loadChat(actor, parsed.data, await deps())) };
  } catch (error) {
    logger().warn("assistant.chat_load_failed", { userId: actor?.userId, code: codeOf(error) });
    return { ok: false };
  }
}

export async function clearAskChatAction(): Promise<{ ok: boolean }> {
  let actor: Actor | null = null;
  try {
    actor = await getActor();
    await clearChat(actor, await deps());
    return { ok: true };
  } catch (error) {
    logger().warn("assistant.chat_clear_failed", { userId: actor?.userId, code: codeOf(error) });
    return { ok: false };
  }
}

/** One write an answer's tap makes, as the existing action it goes through takes it. */
const StepSchema = z
  .object({
    op: z.enum(["create", "update", "delete", "addTask", "schedule", "createHabit"]),
    input: z.unknown(),
  })
  .strict();
export type BatchStep = z.infer<typeof StepSchema>;

/** What undoes a batch, step by step: each existing action's own Undo (a habit by its id). */
export type BatchUndo = {
  kind: "batch";
  steps: Array<{ event: Undo } | { task: TaskUndo } | { habit: HabitId }>;
};
type UndoStep = BatchUndo["steps"][number];

const BatchSchema = z.object({ steps: z.array(StepSchema).min(1).max(MAX_TAP_WRITES) }).strict();
const BatchUndoSchema = z
  .object({
    kind: z.literal("batch"),
    // Each step's contents are checked by the undo action it goes to.
    steps: z
      .array(
        z.union([
          z.object({ event: z.unknown() }).strict(),
          z.object({ task: z.unknown() }).strict(),
          z.object({ habit: z.unknown() }).strict(),
        ]),
      )
      .min(1)
      .max(MAX_TAP_WRITES),
  })
  .strict();

/**
 * Applies one tap of an answer through the existing editor, task and habit actions, in order,
 * with one Undo for all of it. If a step fails, the ones before it are undone; `partial` says that
 * undo failed too, so some writes stayed and sending the tap again would repeat them.
 */
export async function applyBatchAction(
  input: unknown,
): Promise<ActionResult<{ undo: BatchUndo }> | { ok: false; partial: true }> {
  const parsed = BatchSchema.safeParse(input);
  if (!parsed.success) {
    logger().warn("assistant.apply_failed", { code: "validation_failed" });
    return { ok: false };
  }
  const done: UndoStep[] = [];
  for (const step of parsed.data.steps) {
    const undo = await applyStep(step);
    if (!undo) {
      if (await undoSteps(done)) return { ok: false };
      logger().warn("assistant.rollback_failed", { code: "undo_failed" });
      return { ok: false, partial: true };
    }
    done.push(undo);
  }
  return { ok: true, savedAt: Date.now(), undo: { kind: "batch", steps: done } };
}

export async function undoBatchAction(input: unknown): Promise<ActionResult<object>> {
  const parsed = BatchUndoSchema.safeParse(input);
  if (!parsed.success) {
    logger().warn("assistant.undo_failed", { code: "validation_failed" });
    return { ok: false };
  }
  return (await undoSteps(parsed.data.steps as UndoStep[]))
    ? { ok: true, savedAt: Date.now() }
    : { ok: false };
}

/** The step's Undo, or null when it failed (its action has logged why). */
async function applyStep({ op, input }: BatchStep): Promise<UndoStep | null> {
  try {
    if (op === "addTask") {
      const r = await addTaskAction(input);
      return r.ok ? { task: r.undo } : null;
    }
    if (op === "createHabit") {
      const r = await createHabitAction(input);
      return r.ok ? { habit: r.habit.id } : null;
    }
    const action = {
      create: createEventAction,
      update: updateEventAction,
      delete: deleteEventAction,
      schedule: scheduleTaskAction,
    }[op];
    const r = await action(input);
    return r.ok ? { event: r.undo } : null;
  } catch (error) {
    logger().warn("assistant.apply_failed", { code: codeOf(error) });
    return null;
  }
}

/** Undoes the steps last first; true when every one was undone. */
async function undoSteps(steps: readonly UndoStep[]): Promise<boolean> {
  let ok = true;
  for (const step of [...steps].reverse()) {
    try {
      const r =
        "event" in step
          ? await undoEventAction(step.event)
          : "task" in step
            ? await undoTaskAction(step.task)
            : await deleteHabitAction({ id: step.habit });
      ok &&= r.ok;
    } catch (error) {
      logger().warn("assistant.undo_failed", { code: codeOf(error) });
      ok = false;
    }
  }
  return ok;
}
