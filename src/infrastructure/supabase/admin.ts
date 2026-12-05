import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/infrastructure/config/server-env";
import type { Database } from "@/infrastructure/db/database.types";
import { DomainError } from "@/modules/shared/domain";

/** Service-level client that bypasses RLS. Only for narrowly scoped admin paths. */
export function createAdminSupabase(): SupabaseClient<Database> {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = serverEnv();
  if (!url || !key) throw new DomainError("validation_failed", "Supabase is not configured");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
