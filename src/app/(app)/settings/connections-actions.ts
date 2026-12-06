"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { connectionErrorMessage } from "@/components/settings/connection-errors";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { connectCanvas, setCalendarSources } from "@/modules/integrations/application/connect";
import { disconnect } from "@/modules/integrations/application/disconnect";
import { IntegrationError, type IntegrationDeps } from "@/modules/integrations/application/ports";
import { syncNow } from "@/modules/integrations/application/sync";
import { ProviderSchema } from "@/modules/integrations/domain";
import type { Actor } from "@/modules/shared/application";
import { DomainError, InstantSchema, type Instant } from "@/modules/shared/domain";
import { integrationDeps } from "../data";

export type ConnectionActionResult = { ok: true } | { ok: false; message: string };

type Work<T> = (input: T, actor: Actor, deps: IntegrationDeps, now: Instant) => Promise<unknown>;

/**
 * Shared shape of every Connections action: actor first, then input, then the use case.
 * Only mapped copy goes back to the browser, and only ids and codes go to the log.
 * `invalidCode` names the copy for input the schema rejects (an empty Canvas link reads better
 * than the fallback); errors from the use case keep their own code.
 */
async function run<T>(
  action: string,
  schema: z.ZodType<T>,
  raw: unknown,
  work: Work<T>,
  invalidCode = "validation_failed",
): Promise<ConnectionActionResult> {
  const actor = await getActor();
  if (actor === null) return { ok: false, message: "Your session ended. Sign in again." };
  const input = schema.safeParse(raw);
  if (!input.success) return { ok: false, message: connectionErrorMessage(invalidCode) };

  try {
    await work(
      input.data,
      actor,
      await integrationDeps(),
      InstantSchema.parse(new Date().toISOString()),
    );
  } catch (error) {
    const known = error instanceof IntegrationError || error instanceof DomainError;
    const code = known ? error.code : "unexpected";
    logger().warn(`connections.${action}_failed`, { userId: actor.userId, code });
    return { ok: false, message: connectionErrorMessage(code) };
  } finally {
    // Also after a failure: the use case may have written before throwing (a save, then its sync).
    revalidatePath("/settings/connections");
  }
  return { ok: true };
}

const CanvasInput = z.object({ url: z.string().trim().min(1).max(2048) });

/** The feed URL is a secret: it goes to the use case only, never back to the page or the log. */
export async function connectCanvasAction(formData: FormData) {
  return run(
    "connect_canvas",
    CanvasInput,
    { url: formData.get("url") },
    ({ url }, actor, deps, now) => connectCanvas(actor, url, deps, now),
    "canvas_not_a_feed",
  );
}

export async function disconnectAction(formData: FormData) {
  return run(
    "disconnect",
    z.object({ provider: ProviderSchema }),
    { provider: formData.get("provider") },
    ({ provider }, actor, deps) =>
      disconnect(actor, provider, deps, (code) =>
        logger().warn("integrations.revoke_failed", { userId: actor.userId, code }),
      ),
  );
}

export async function syncNowAction() {
  return run("sync_now", z.undefined(), undefined, (_, actor, deps, now) =>
    syncNow(actor, deps, now, (fields) =>
      logger().warn("integrations.sync_failed", { userId: actor.userId, ...fields }),
    ),
  );
}

const SourcesInput = z.object({
  // The use case checks the choices' shape and ownership; this only turns the field into data.
  sources: z
    .string()
    .max(100_000)
    .transform((text, ctx) => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "sources is not JSON" });
        return z.NEVER;
      }
    }),
});

export async function saveCalendarSourcesAction(formData: FormData) {
  return run(
    "save_calendar_sources",
    SourcesInput,
    { sources: formData.get("sources") },
    ({ sources }, actor, deps, now) => setCalendarSources(actor, sources, deps, now),
  );
}
