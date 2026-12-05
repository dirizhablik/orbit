"use server";

import { getActor } from "@/infrastructure/auth/get-actor";
import { deps } from "./data";
import { completeFirstRun } from "@/modules/profile/application/use-cases";
import { InstantSchema } from "@/modules/shared/domain";

/** The time zone is untrusted browser input; completeFirstRun parses it. */
export async function runFirstRun(timeZone: unknown): Promise<void> {
  const now = InstantSchema.parse(new Date().toISOString());
  await completeFirstRun(await getActor(), timeZone, await deps(), now);
}
