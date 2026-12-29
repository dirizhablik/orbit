import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SuggestionKindSchema,
  type BasicsRepository,
  type SuggestionLogRow,
} from "@/modules/basics/application/ports";
import {
  RoutineSchema,
  type BasicOverride,
  type MealName,
  type Routine,
  type SleepOverride,
} from "@/modules/basics/domain";
import {
  DomainError,
  LifeAreaIdSchema,
  LocalDateSchema,
  type LocalDate,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";

const toSleep = (r: { night: string; bed_minute: number; wake_minute: number }): SleepOverride => ({
  night: LocalDateSchema.parse(r.night),
  bed: r.bed_minute,
  wake: r.wake_minute,
});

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
    listAll: async (userId: UserId): Promise<BasicOverride[]> => {
      const { data, error } = await this.db
        .from("basic_overrides")
        .select("date, meal, skipped, moved_minute")
        .eq("owner_id", userId)
        .order("date")
        .order("meal");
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

  sleep = {
    list: async (
      userId: UserId,
      range: { from: LocalDate; to: LocalDate },
    ): Promise<SleepOverride[]> => {
      const { data, error } = await this.db
        .from("sleep_overrides")
        .select("night, bed_minute, wake_minute")
        .eq("owner_id", userId)
        .gte("night", range.from)
        .lt("night", range.to);
      if (error) throw new DomainError("storage_failed", `Sleep read failed: ${error.code}`);
      return data.map(toSleep);
    },
    listAll: async (userId: UserId): Promise<SleepOverride[]> => {
      const { data, error } = await this.db
        .from("sleep_overrides")
        .select("night, bed_minute, wake_minute")
        .eq("owner_id", userId)
        .order("night");
      if (error) throw new DomainError("storage_failed", `Sleep read failed: ${error.code}`);
      return data.map(toSleep);
    },
    set: async (userId: UserId, o: SleepOverride): Promise<void> => {
      const { error } = await this.db
        .from("sleep_overrides")
        .upsert(
          { owner_id: userId, night: o.night, bed_minute: o.bed, wake_minute: o.wake },
          { onConflict: "owner_id,night" },
        );
      if (error) throw new DomainError("storage_failed", `Sleep save failed: ${error.code}`);
    },
    clear: async (userId: UserId, night: LocalDate): Promise<void> => {
      const { error } = await this.db
        .from("sleep_overrides")
        .delete()
        .eq("owner_id", userId)
        .eq("night", night);
      if (error) throw new DomainError("storage_failed", `Sleep clear failed: ${error.code}`);
    },
  };

  dismissals = {
    list: async (userId: UserId, date: LocalDate): Promise<string[]> => {
      const { data, error } = await this.db
        .from("notice_dismissals")
        .select("notice_id")
        .eq("owner_id", userId)
        .eq("date", date);
      if (error) throw new DomainError("storage_failed", `Dismissal read failed: ${error.code}`);
      return data.map((r) => r.notice_id);
    },
    listAll: async (userId: UserId) => {
      const { data, error } = await this.db
        .from("notice_dismissals")
        .select("notice_id, date")
        .eq("owner_id", userId)
        .order("date")
        .order("notice_id");
      if (error) throw new DomainError("storage_failed", `Dismissal read failed: ${error.code}`);
      return data.map((r) => ({ noticeId: r.notice_id, date: LocalDateSchema.parse(r.date) }));
    },
    add: async (userId: UserId, noticeId: string, date: LocalDate): Promise<void> => {
      const { error } = await this.db
        .from("notice_dismissals")
        .upsert(
          { owner_id: userId, notice_id: noticeId, date },
          { onConflict: "owner_id,notice_id,date", ignoreDuplicates: true },
        );
      if (error) throw new DomainError("storage_failed", `Dismissal save failed: ${error.code}`);
    },
  };

  private async logRows(userId: UserId, since: LocalDate | null): Promise<SuggestionLogRow[]> {
    let query = this.db
      .from("suggestion_log")
      .select("kind, life_area_id, weekday, hour, date, outcome")
      .eq("owner_id", userId);
    if (since !== null) query = query.gte("date", since);
    const { data, error } = await query.order("date").order("hour");
    if (error) throw new DomainError("storage_failed", `Suggestion log read failed: ${error.code}`);
    return data.map((r) => ({
      kind: SuggestionKindSchema.parse(r.kind),
      lifeAreaId: r.life_area_id === null ? null : LifeAreaIdSchema.parse(r.life_area_id),
      weekday: r.weekday,
      hour: r.hour,
      date: LocalDateSchema.parse(r.date),
      outcome: r.outcome as SuggestionLogRow["outcome"],
    }));
  }

  log = {
    listAll: (userId: UserId) => this.logRows(userId, null),
    listSince: (userId: UserId, since: LocalDate) => this.logRows(userId, since),
    add: async (userId: UserId, row: SuggestionLogRow): Promise<void> => {
      const { error } = await this.db.from("suggestion_log").insert({
        owner_id: userId,
        kind: row.kind,
        life_area_id: row.lifeAreaId,
        weekday: row.weekday,
        hour: row.hour,
        date: row.date,
        outcome: row.outcome,
      });
      if (error) throw new DomainError("storage_failed", `Suggestion log failed: ${error.code}`);
    },
  };
}
