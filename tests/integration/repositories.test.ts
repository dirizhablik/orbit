import { afterEach, describe, expect, it } from "vitest";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseTaskRepository } from "@/infrastructure/db/task-repository";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import {
  LocalDateSchema,
  TimeZoneIdSchema,
  type Instant,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  const admin = adminClient();
  await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
});

async function newUser() {
  const user = await createTestUser("repo");
  created.push(user.id);
  return { ...user, id: user.id as UserId };
}

describe("supabase adapters", () => {
  it("profile adapter round-trips an update", async () => {
    const user = await newUser();
    const profiles = new SupabaseProfileRepository(user.client);
    const before = await profiles.get(user.id);
    expect(before).toMatchObject({ timeZone: "UTC", onboardingStatus: "not_started" });

    const updated = await profiles.update(user.id, {
      timeZone: TimeZoneIdSchema.parse("America/New_York"),
      onboardingStatus: "in_progress",
      preferences: { timeFormat: "24h", askOrbitAi: true },
    });

    expect(before?.preferences.askOrbitAi).toBe(false);
    expect(updated).toMatchObject({
      timeZone: "America/New_York",
      onboardingStatus: "in_progress",
      preferences: { weekStartsOn: "monday", timeFormat: "24h", askOrbitAi: true },
    });
    expect(await profiles.get(user.id)).toEqual(updated);
    // Proves the set_updated_at trigger fires on update.
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(before!.updatedAt));
  });

  it("insertMany twice keeps 7 areas", async () => {
    const user = await newUser();
    const areas = new SupabaseLifeAreaRepository(user.client);
    const now = new Date().toISOString() as Instant;
    await Promise.all([
      areas.insertMany(user.id, DEFAULT_LIFE_AREAS, now),
      areas.insertMany(user.id, DEFAULT_LIFE_AREAS, now),
    ]);
    const list = await areas.list(user.id);
    expect(list).toHaveLength(7);
    expect(list.map((a) => a.name)).toEqual(DEFAULT_LIFE_AREAS.map((a) => a.name));
  });

  it("task adapter round-trips insert, update, read and remove", async () => {
    const [alice, bob] = [await newUser(), await newUser()];
    const tasks = new SupabaseTaskRepository(alice.client);
    const id = tasks.newId();
    const createdAt = "2026-11-01T08:00:00Z" as Instant;
    const task = {
      id,
      title: "Write essay",
      lifeAreaId: null,
      estimateMinutes: 45,
      due: null,
      status: "todo" as const,
      completedAt: null,
      createdAt,
    };
    await tasks.insert(alice.id, { ...task, source: "orbit" });
    expect(await tasks.get(alice.id, id)).toMatchObject({
      ...task,
      source: "orbit",
      calendarSourceId: null,
      block: null,
    });

    const due = {
      kind: "date",
      date: LocalDateSchema.parse("2026-12-12"),
      timeZone: TimeZoneIdSchema.parse("UTC"),
    } as const;
    const done = "2026-12-09T15:00:00Z" as Instant;
    await tasks.update(alice.id, id, { due, status: "done", completedAt: done });
    expect(await tasks.get(alice.id, id)).toMatchObject({ due, status: "done", completedAt: done });
    expect(await tasks.listOpen(alice.id)).toEqual([]);
    await tasks.update(alice.id, id, { status: "todo", completedAt: null, due: null });
    expect((await tasks.listOpen(alice.id)).map((t) => t.id)).toEqual([id]);

    // Another user's task reads as missing and its writes match no row.
    expect(await new SupabaseTaskRepository(bob.client).get(bob.id, id)).toBeNull();
    await expect(tasks.update(bob.id, id, { title: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(tasks.remove(bob.id, id)).rejects.toMatchObject({ code: "not_found" });

    await tasks.remove(alice.id, id);
    expect(await tasks.get(alice.id, id)).toBeNull();
    await expect(tasks.remove(alice.id, id as TaskId)).rejects.toMatchObject({ code: "not_found" });
  });
});
