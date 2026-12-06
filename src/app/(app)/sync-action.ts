"use server";

import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { syncIfStale } from "@/modules/integrations/application/sync";
import { InstantSchema } from "@/modules/shared/domain";
import { integrationDepsIfConfigured } from "./data";

/** Runs on every app open: syncs the actor's stale connections. Failures are stored on them. */
export async function syncIfStaleAction(): Promise<{ changed: boolean }> {
  const deps = await integrationDepsIfConfigured();
  if (!deps) return { changed: false };
  const actor = await getActor();
  return syncIfStale(actor, deps, InstantSchema.parse(new Date().toISOString()), (fields) =>
    logger().warn("integrations.sync_failed", { userId: actor?.userId, ...fields }),
  );
}
