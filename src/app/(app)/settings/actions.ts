"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/infrastructure/auth/get-actor";
import { logger } from "@/infrastructure/logging/server-logger";
import { createServerSupabase } from "@/infrastructure/supabase/server";
import { DomainError } from "@/modules/shared/domain";
import { deleteAccount } from "@/modules/profile/application/account-use-cases";
import { updateProfile } from "@/modules/profile/application/use-cases";
import { deps, integrationDepsIfConfigured } from "../data";

/** Only these fields are read from the form; updateProfile parses them strictly. */
export async function saveAccount(formData: FormData): Promise<{ ok: boolean }> {
  const input = {
    displayName: formData.get("displayName"),
    timeZone: formData.get("timeZone"),
    weekStartsOn: formData.get("weekStartsOn"),
    timeFormat: formData.get("timeFormat"),
  };
  try {
    await updateProfile(await getActor(), input, await deps());
  } catch (error) {
    if (error instanceof DomainError && error.code === "validation_failed") return { ok: false };
    throw error;
  }
  revalidatePath("/", "layout"); // the top bar shows the name
  return { ok: true };
}

/** The Ask Orbit AI switch. Only a boolean is accepted; updateProfile parses it strictly. */
export async function saveAskOrbitAi(on: boolean): Promise<{ ok: boolean }> {
  try {
    await updateProfile(await getActor(), { askOrbitAi: on }, await deps());
  } catch (error) {
    if (error instanceof DomainError && error.code === "validation_failed") return { ok: false };
    throw error;
  }
  revalidatePath("/settings/privacy");
  return { ok: true };
}

export async function confirmDeleteAccount(formData: FormData): Promise<void> {
  const actor = await getActor();
  await deleteAccount(
    actor,
    formData.get("confirmation"),
    { ...(await deps()), integrations: await integrationDepsIfConfigured() },
    (code) =>
      logger().warn("integrations.revoke_on_delete_failed", { userId: actor?.userId, code }),
  );
  await (await createServerSupabase()).auth.signOut({ scope: "local" });
  redirect("/sign-in?deleted=1");
}
