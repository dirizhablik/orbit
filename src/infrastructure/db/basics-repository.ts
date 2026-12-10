import type { SupabaseClient } from "@supabase/supabase-js";
import type { BasicsRepository } from "@/modules/basics/application/ports";
import {
  RoutineSchema,
  type BasicOverride,
  type MealName,
  type Routine,
} from "@/modules/basics/domain";
import { DomainError, LocalDateSchema, type LocalDate, type UserId } from "@/modules/shared/domain";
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

  overrides = {
    list: async (
      userId: UserId,
      range: { from: LocalDate; to: LocalDate },
    ): Promise<BasicOverride[]> => {
      const { data, error } = await this.db
        .from("basic_overrides")
        .select("date, meal, skipped, moved_minute")
        .eq("owner_id", userId)
        .gte("date", range.from)
        .lt("date", range.to);
      if (error) throw new DomainError("storage_failed", `Override read failed: ${error.code}`);
      return data.map((r) => ({
        date: LocalDateSchema.parse(r.date),
        meal: r.meal as MealName,
        skipped: r.skipped,
        movedMinute: r.moved_minute,
      }));
    },
    set: async (userId: UserId, o: BasicOverride): Promise<void> => {
      const { error } = await this.db.from("basic_overrides").upsert(
        {
          owner_id: userId,
          date: o.date,
          meal: o.meal,
          skipped: o.skipped,
          moved_minute: o.movedMinute,
        },
        { onConflict: "owner_id,date,meal" },
      );
      if (error) throw new DomainError("storage_failed", `Override save failed: ${error.code}`);
    },
    clear: async (userId: UserId, date: LocalDate, meal: MealName): Promise<void> => {
      const { error } = await this.db
        .from("basic_overrides")
        .delete()
        .eq("owner_id", userId)
        .eq("date", date)
        .eq("meal", meal);
      if (error) throw new DomainError("storage_failed", `Override clear failed: ${error.code}`);
    },
  };
}
