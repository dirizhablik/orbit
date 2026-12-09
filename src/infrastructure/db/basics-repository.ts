import type { SupabaseClient } from "@supabase/supabase-js";
import type { BasicsRepository } from "@/modules/basics/application/ports";
import { RoutineSchema, type Routine } from "@/modules/basics/domain";
import { DomainError, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";

export class SupabaseBasicsRepository implements BasicsRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  routine = {
    get: async (userId: UserId): Promise<Routine | null> => {
      const { data, error } = await this.db
        .from("routine_settings")
        .select("settings")
        .eq("owner_id", userId)
        .maybeSingle();
      if (error) throw new DomainError("storage_failed", `Routine read failed: ${error.code}`);
      if (!data) return null;
      // A row the schema no longer accepts is treated as unset rather than breaking every page.
      const parsed = RoutineSchema.safeParse(data.settings);
      return parsed.success ? parsed.data : null;
    },
    save: async (userId: UserId, routine: Routine): Promise<void> => {
      const { error } = await this.db
        .from("routine_settings")
        .upsert(
          { owner_id: userId, settings: routine, updated_at: new Date().toISOString() },
          { onConflict: "owner_id" },
        );
      if (error) throw new DomainError("storage_failed", `Routine save failed: ${error.code}`);
    },
  };
}
