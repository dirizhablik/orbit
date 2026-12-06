import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/infrastructure/config/server-env";
import type { Database } from "@/infrastructure/db/database.types";
import { IntegrationError } from "@/modules/integrations/application/ports";

/** Service-level client that bypasses RLS. Only for narrowly scoped admin paths. */
export function createAdminSupabase(): SupabaseClient<Database> {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = serverEnv();
  // Its own code, so the UI says "not set up on this server" instead of blaming the user's input.
  if (!url || !key) throw new IntegrationError("integrations_not_configured");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
