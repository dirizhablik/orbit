"use server";

import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { backfillGuesses } from "@/modules/area-guess/application/use-cases";
import { syncIfStale } from "@/modules/integrations/application/sync";
import { DomainError, InstantSchema } from "@/modules/shared/domain";
import { deps as appDeps, integrationDepsIfConfigured } from "./data";

/**
 * Runs on every app open: syncs the actor's stale connections (failures are stored on them), then
 * guesses the areas of events that have none yet. Guessing never fails the open.
 */
export async function syncIfStaleAction(): Promise<{ changed: boolean }> {
  const deps = await integrationDepsIfConfigured();
  const actor = await getActor();
  const { changed } = deps
    ? await syncIfStale(actor, deps, InstantSchema.parse(new Date().toISOString()), (fields) =>
        logger().warn("integrations.sync_failed", { userId: actor?.userId, ...fields }),
      )
    : { changed: false };
  if (!actor) return { changed };
  try {
    const { guessed } = await backfillGuesses(actor.userId, await appDeps());
    return { changed: changed || guessed > 0 };
  } catch (error) {
    logger().warn("area_guess.backfill_failed", {
      userId: actor?.userId,
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return { changed };
  }
}
