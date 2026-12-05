import "server-only";
import { getActor } from "@/infrastructure/auth/get-actor";
import { serverEnv } from "@/infrastructure/config/server-env";
import { createSecretBox } from "@/infrastructure/crypto/secret-box";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseSecretStore } from "@/infrastructure/db/connection-secrets-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { FetchGoogleCalendarClient } from "@/infrastructure/google/google-calendar-client";
import { createServerSupabase } from "@/infrastructure/supabase/server";
import { IntegrationError } from "@/modules/integrations/application/ports";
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

/**
 * Calendar integrations. No Canvas client yet (Task 7), so callers pick what they use.
 * Throws `google_not_configured` when the OAuth client or encryption key is missing.
 */
export async function integrationDeps() {
  const env = serverEnv();
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET;
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!clientId || !clientSecret || !key) throw new IntegrationError("google_not_configured");

  const db = await createServerSupabase();
  return {
    connections: new SupabaseConnectionRepository(db),
    secrets: new SupabaseSecretStore(createSecretBox(key)),
    sources: new SupabaseCalendarSourceRepository(db),
    items: new SupabaseSyncedItemRepository(db),
    google: new FetchGoogleCalendarClient(clientId, clientSecret),
    areas: new SupabaseLifeAreaRepository(db),
    profiles: new SupabaseProfileRepository(db),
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
