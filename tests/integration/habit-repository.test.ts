import { afterEach, describe, expect, it } from "vitest";
import { SupabaseHabitRepository } from "@/infrastructure/db/habit-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { createHabit, deleteHabit, updateHabit } from "@/modules/habits/application";
import { AREA_PALETTE } from "@/modules/life-areas/domain";
import type { Instant, LocalDate, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});
async function newUser() {
  const user = await createTestUser("habit-repo");
  created.push(user.id);
  const areas = new SupabaseLifeAreaRepository(user.client);
  const habits = new SupabaseHabitRepository(user.client);
  const userId = user.id as UserId;
  const area = await areas.insert(
    userId,
    { name: "Gym", color: AREA_PALETTE[2]!, kind: "custom", weight: 5, sortOrder: 0 },
    now(),
  );
  return { user, userId, areas, habits, area, actor: { kind: "user" as const, userId } };
}
const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z") as Instant;
const day = (d: string) => d as LocalDate;

describe("habits under RLS", () => {
  it("create, update and delete round-trip, with check-offs", async () => {
    const { userId, areas, habits, area, actor } = await newUser();
    const made = await createHabit(
      actor,
      {
        lifeAreaId: area.id,
        title: "Lift",
        cadence: { kind: "every_days", days: 10 },
        counting: "both",
        keyword: "gym",
      },
      { areas, habits },
      now(),
    );
    expect(made).toMatchObject({ cadence: { kind: "every_days", days: 10 }, keyword: "gym" });
    await updateHabit(
      actor,
      { id: made.id, cadence: { kind: "per_week", times: 2 }, active: false },
      { habits },
    );
    expect(await habits.get(userId, made.id)).toMatchObject({
      cadence: { kind: "per_week", times: 2 },
      active: false,
    });

    await habits.addCheckoff(userId, made.id, day("2026-03-07"));
    await habits.addCheckoff(userId, made.id, day("2026-03-07")); // idempotent
    await habits.addCheckoff(userId, made.id, day("2026-03-20"));
    expect(await habits.listAllCheckoffs(userId)).toHaveLength(2);
    expect(
      await habits.checkoffs(userId, { from: day("2026-03-01"), to: day("2026-03-07") }),
    ).toEqual([{ habitId: made.id, date: "2026-03-07" }]);
    await habits.removeCheckoff(userId, made.id, day("2026-03-07"));
    expect(await habits.listAllCheckoffs(userId)).toHaveLength(1);

    await deleteHabit(actor, { id: made.id }, { habits });
    expect(await habits.list(userId)).toEqual([]);
    expect(await habits.listAllCheckoffs(userId)).toEqual([]); // cascaded
  });

  it("another user cannot read, change or check off my habit", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const made = await alice.habits.insert(
      alice.userId,
      {
        lifeAreaId: alice.area.id,
        title: "Mine",
        cadence: { kind: "per_week", times: 1 },
        counting: "checkoff",
        keyword: null,
        active: true,
      },
      now(),
    );
    const bobView = new SupabaseHabitRepository(bob.user.client);
    expect(await bobView.get(alice.userId, made.id)).toBeNull();
    await bobView.update(alice.userId, made.id, { title: "Stolen" });
    await bobView.remove(alice.userId, made.id);
    await expect(
      bobView.addCheckoff(alice.userId, made.id, day("2026-03-07")),
    ).rejects.toMatchObject({
      code: "storage_failed",
    });
    expect(await alice.habits.get(alice.userId, made.id)).toMatchObject({ title: "Mine" });
  });
});
