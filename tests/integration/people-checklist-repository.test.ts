import { afterEach, describe, expect, it } from "vitest";
import { SupabaseChecklistRepository } from "@/infrastructure/db/checklist-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { AREA_PALETTE } from "@/modules/life-areas/domain";
import type { Instant, LocalDate, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});
const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z") as Instant;
async function newUser() {
  const user = await createTestUser("people-repo");
  created.push(user.id);
  const userId = user.id as UserId;
  const area = await new SupabaseLifeAreaRepository(user.client).insert(
    userId,
    { name: "Friends", color: AREA_PALETTE[2]!, kind: "custom", weight: 5, sortOrder: 0 },
    now(),
  );
  return {
    user,
    userId,
    area,
    people: new SupabasePeopleRepository(user.client),
    checklist: new SupabaseChecklistRepository(user.client),
  };
}

describe("people under RLS", () => {
  it("round-trips, and another user sees nothing and changes nothing", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const p = await alice.people.insert(
      alice.userId,
      { lifeAreaId: alice.area.id, name: "Mom", everyDays: 7, lastSeenOn: null },
      now(),
    );
    await alice.people.update(alice.userId, p.id, {
      everyDays: 14,
      lastSeenOn: "2026-03-07" as LocalDate,
    });
    expect(await alice.people.list(alice.userId)).toMatchObject([
      { name: "Mom", everyDays: 14, lastSeenOn: "2026-03-07" },
    ]);
    const bobView = new SupabasePeopleRepository(bob.user.client);
    expect(await bobView.list(alice.userId)).toEqual([]);
    await bobView.update(alice.userId, p.id, { name: "Stolen" });
    await bobView.remove(alice.userId, p.id);
    expect(await alice.people.list(alice.userId)).toMatchObject([{ name: "Mom" }]);
    await alice.people.remove(alice.userId, p.id);
    expect(await alice.people.list(alice.userId)).toEqual([]);
  });
});

describe("checklist under RLS", () => {
  it("round-trips with clear-done and reorder, hidden from others", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const add = (text: string, sortOrder: number) =>
      alice.checklist.insert(
        alice.userId,
        { lifeAreaId: alice.area.id, text, done: false, sortOrder },
        now(),
      );
    const [a, b, c] = [await add("a", 0), await add("b", 1), await add("c", 2)] as [
      Awaited<ReturnType<typeof add>>,
      Awaited<ReturnType<typeof add>>,
      Awaited<ReturnType<typeof add>>,
    ];
    await alice.checklist.update(alice.userId, a.id, { done: true, text: "a2" });
    await alice.checklist.reorder(alice.userId, alice.area.id, [c.id, b.id, a.id]);
    expect((await alice.checklist.list(alice.userId)).map((i) => i.text)).toEqual(["c", "b", "a2"]);

    const bobView = new SupabaseChecklistRepository(bob.user.client);
    expect(await bobView.list(alice.userId)).toEqual([]);
    await bobView.removeDone(alice.userId, alice.area.id);
    await bobView.remove(alice.userId, b.id);
    expect(await alice.checklist.list(alice.userId)).toHaveLength(3);

    await alice.checklist.removeDone(alice.userId, alice.area.id);
    expect((await alice.checklist.list(alice.userId)).map((i) => i.text)).toEqual(["c", "b"]);
    await alice.checklist.remove(alice.userId, b.id);
    expect(await alice.checklist.list(alice.userId)).toHaveLength(1);
  });
});
