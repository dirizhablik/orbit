import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { serverEnv } from "@/infrastructure/config/server-env";
import type { Database } from "@/infrastructure/db/database.types";
import { DomainError } from "@/modules/shared/domain";

/** Per-request client acting as the signed-in user (RLS applies). */
export async function createServerSupabase(): Promise<SupabaseClient<Database>> {
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key } = serverEnv();
  if (!url || !key) throw new DomainError("validation_failed", "Supabase is not configured");
  const cookieStore = await cookies();
  return createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet)
            cookieStore.set(name, value, options);
        } catch {
          // Server Components can't set cookies; the proxy refreshes sessions instead.
        }
      },
    },
  });
}
