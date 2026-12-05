"use server";

import { getActor } from "@/infrastructure/auth/get-actor";
import { syncIfStale } from "@/modules/integrations/application/sync";
import { InstantSchema } from "@/modules/shared/domain";
import { integrationDepsIfConfigured } from "./data";

/** Runs on every app open: syncs the actor's stale connections. Failures are stored on them. */
export async function syncIfStaleAction(): Promise<{ changed: boolean }> {
  const deps = await integrationDepsIfConfigured();
  if (!deps) return { changed: false };
  return syncIfStale(await getActor(), deps, InstantSchema.parse(new Date().toISOString()));
}
