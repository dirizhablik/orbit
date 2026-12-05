import "server-only";
import { createServerSupabase } from "@/infrastructure/supabase/server";
import type { Actor } from "@/modules/shared/application";
import { UserIdSchema } from "@/modules/shared/domain";

/** The verified signed-in user, or null. getClaims() verifies the JWT signature; never trust getSession(). */
export async function getActor(): Promise<Actor | null> {
  try {
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data) return null;
    const userId = UserIdSchema.safeParse(data.claims.sub);
    return userId.success ? { kind: "user", userId: userId.data } : null;
  } catch {
    return null;
  }
}
