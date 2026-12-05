import "server-only";
import { getActor } from "@/infrastructure/auth/get-actor";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { createServerSupabase } from "@/infrastructure/supabase/server";
import { listLifeAreas } from "@/modules/life-areas/application/use-cases";
import { getProfile } from "@/modules/profile/application/use-cases";

/**
 * Composition root for the signed-in app: wires adapters to use cases for this request.
 * A .ts file because ESLint keeps .tsx (pages, components) off infrastructure.
 */
export async function deps() {
  const db = await createServerSupabase();
  return {
    profiles: new SupabaseProfileRepository(db),
    areas: new SupabaseLifeAreaRepository(db),
    deleter: new SupabaseAccountDeleter(),
  };
}

export async function loadProfile() {
  return getProfile(await getActor(), await deps());
}

export async function loadLifeAreas() {
  return listLifeAreas(await getActor(), await deps());
}

export async function isSignedIn() {
  return (await getActor()) !== null;
}
