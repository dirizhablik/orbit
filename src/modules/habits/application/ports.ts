import type { HabitId, Instant, LocalDate, UserId } from "@/modules/shared/domain";
import type { Habit, HabitCheckoff } from "../domain";

export type HabitFields = Partial<
  Pick<Habit, "title" | "cadence" | "counting" | "keyword" | "active">
>;

export interface HabitRepository {
  list(userId: UserId): Promise<Habit[]>;
  get(userId: UserId, id: HabitId): Promise<Habit | null>;
  insert(userId: UserId, habit: Omit<Habit, "id" | "createdAt">, now: Instant): Promise<Habit>;
  update(userId: UserId, id: HabitId, fields: HabitFields): Promise<void>;
  remove(userId: UserId, id: HabitId): Promise<void>;
  /** Check-offs on `[from, to]`, both days included. */
  checkoffs(userId: UserId, range: { from: LocalDate; to: LocalDate }): Promise<HabitCheckoff[]>;
  /** Idempotent: a day already checked stays checked. */
  addCheckoff(userId: UserId, habitId: HabitId, date: LocalDate): Promise<void>;
  removeCheckoff(userId: UserId, habitId: HabitId, date: LocalDate): Promise<void>;
  listAllCheckoffs(userId: UserId): Promise<HabitCheckoff[]>;
}
