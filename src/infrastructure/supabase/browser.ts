import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/infrastructure/db/database.types";
import { DomainError } from "@/modules/shared/domain";

/** Browser client: publishable key only. Must read process.env.NEXT_PUBLIC_* literally so Next inlines them. */
export function createBrowserSupabase(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new DomainError("validation_failed", "Supabase is not configured");
  return createBrowserClient<Database>(url, key);
}
