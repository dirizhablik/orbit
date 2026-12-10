import type { SupabaseClient } from "@supabase/supabase-js";
import type { HabitFields, HabitRepository } from "@/modules/habits/application/ports";
import type { Habit, HabitCheckoff, HabitCadence } from "@/modules/habits/domain";
import {
  DomainError,
  HabitIdSchema,
  LocalDateSchema,
  type HabitId,
  type Instant,
  type LocalDate,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { habitFromRow } from "./mappers";

const cadenceColumns = (c: HabitCadence) =>
  c.kind === "per_week"
    ? { cadence_kind: c.kind, cadence_n: c.times }
    : { cadence_kind: c.kind, cadence_n: c.days };

function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `Habit ${what} failed: ${error.code}`);
}

type CheckoffRow = { habit_id: string; date: string };
const checkoffFromRow = (r: CheckoffRow): HabitCheckoff => ({
  habitId: HabitIdSchema.parse(r.habit_id),
  date: LocalDateSchema.parse(r.date),
});

export class SupabaseHabitRepository implements HabitRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(userId: UserId): Promise<Habit[]> {
    const { data, error } = await this.db
      .from("habits")
      .select("*")
      .eq("owner_id", userId)
      .order("created_at");
    if (error) fail("read", error);
    return data.map(habitFromRow);
  }

  async get(userId: UserId, id: HabitId): Promise<Habit | null> {
    const { data, error } = await this.db
      .from("habits")
      .select("*")
      .eq("owner_id", userId)
      .eq("id", id)
      .maybeSingle();
    if (error) fail("read", error);
    return data && habitFromRow(data);
  }

  async insert(
    userId: UserId,
    habit: Omit<Habit, "id" | "createdAt">,
    now: Instant,
  ): Promise<Habit> {
    const { data, error } = await this.db
      .from("habits")
      .insert({
        owner_id: userId,
        life_area_id: habit.lifeAreaId,
        title: habit.title,
        ...cadenceColumns(habit.cadence),
        counting: habit.counting,
        keyword: habit.keyword,
        active: habit.active,
        created_at: now,
      })
      .select()
      .single();
    if (error) fail("insert", error);
    return habitFromRow(data);
  }

  async update(userId: UserId, id: HabitId, fields: HabitFields) {
    const { cadence, ...rest } = fields;
    const { error } = await this.db
      .from("habits")
      .update({ ...rest, ...(cadence && cadenceColumns(cadence)) })
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) fail("update", error);
  }

  async remove(userId: UserId, id: HabitId) {
    const { error } = await this.db.from("habits").delete().eq("owner_id", userId).eq("id", id);
    if (error) fail("delete", error);
  }

  async checkoffs(userId: UserId, range: { from: LocalDate; to: LocalDate }) {
    const { data, error } = await this.db
      .from("habit_checkoffs")
      .select("habit_id, date")
      .eq("owner_id", userId)
      .gte("date", range.from)
      .lte("date", range.to);
    if (error) fail("check-off read", error);
    return data.map(checkoffFromRow);
  }

  async addCheckoff(userId: UserId, habitId: HabitId, date: LocalDate) {
    const { error } = await this.db
      .from("habit_checkoffs")
      .upsert(
        { owner_id: userId, habit_id: habitId, date },
        { onConflict: "owner_id,habit_id,date", ignoreDuplicates: true },
      );
    if (error) fail("check-off insert", error);
  }

  async removeCheckoff(userId: UserId, habitId: HabitId, date: LocalDate) {
    const { error } = await this.db
      .from("habit_checkoffs")
      .delete()
      .eq("owner_id", userId)
      .eq("habit_id", habitId)
      .eq("date", date);
    if (error) fail("check-off delete", error);
  }

  async listAllCheckoffs(userId: UserId) {
    const { data, error } = await this.db
      .from("habit_checkoffs")
      .select("habit_id, date")
      .eq("owner_id", userId);
    if (error) fail("check-off read", error);
    return data.map(checkoffFromRow);
  }
}
