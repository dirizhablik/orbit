import { afterEach, describe, expect, it } from "vitest";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import type { CalendarSource } from "@/modules/integrations/domain";
import type { Instant, TimeZoneId, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const created: string[] = [];
async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  created.push(user.id);
  return user;
}

afterEach(async () => {
  const admin = adminClient();
  const results = await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
  for (const { error } of results) {
    if (error && error.status !== 404 && error.code !== "user_not_found") throw error;
  }
});

async function orbitTask(user: TestUser, extra: Record<string, unknown> = {}) {
  return user.client
    .from("tasks")
    .insert({ owner_id: user.id, title: "Write essay", source: "orbit", ...extra })
    .select()
    .single();
}

function eventRow(owner_id: string, extra: Record<string, unknown> = {}) {
  return {
    owner_id,
    title: "Work on essay",
    start_at: "2026-12-12T10:00:00Z",
    end_at: "2026-12-12T11:00:00Z",
    time_zone: "UTC",
    ...extra,
  };
}

describe("tasks.estimate_minutes", () => {
  it("accepts 15 and 480, rejects 10, 490 and 20", async () => {
    const a = await newUser("a");
    for (const ok of [15, 480]) {
      expect((await orbitTask(a, { estimate_minutes: ok })).error).toBeNull();
    }
    for (const bad of [10, 490, 20]) {
      expect((await orbitTask(a, { estimate_minutes: bad })).error?.code).toBe("23514");
    }
  });
});

describe("event to task link", () => {
  it("is invisible and unusable to another owner", async () => {
    const a = await newUser("a");
    const b = await newUser("b");
    const task = (await orbitTask(a)).data!;
    expect((await b.client.from("tasks").select().eq("id", task.id)).data).toEqual([]);
    const upd = await b.client.from("tasks").update({ title: "hacked" }).eq("id", task.id).select();
    expect(upd.data).toEqual([]);
    const ev = await b.client.from("events").insert(eventRow(b.id, { task_id: task.id }));
    expect(ev.error?.code).toBe("23503");
  });

  it("allows only one event per task", async () => {
    const a = await newUser("a");
    const task = (await orbitTask(a)).data!;
    expect(
      (await a.client.from("events").insert(eventRow(a.id, { task_id: task.id }))).error,
    ).toBeNull();
    const dup = await a.client.from("events").insert(eventRow(a.id, { task_id: task.id }));
    expect(dup.error?.code).toBe("23505");
  });

  it("leaves the event with a null task_id when the task is deleted", async () => {
    const a = await newUser("a");
    const task = (await orbitTask(a)).data!;
    const ev = await a.client
      .from("events")
      .insert(eventRow(a.id, { task_id: task.id }))
      .select()
      .single();
    expect((await a.client.from("tasks").delete().eq("id", task.id)).error).toBeNull();
    const after = await a.client.from("events").select().eq("id", ev.data!.id).single();
    expect(after.data!.task_id).toBeNull();
  });

  it("restore_event re-inserts the event linked to its task", async () => {
    const a = await newUser("a");
    const task = (await orbitTask(a)).data!;
    const ev = (
      await a.client
        .from("events")
        .insert(eventRow(a.id, { task_id: task.id }))
        .select()
        .single()
    ).data!;
    expect((await a.client.from("events").delete().eq("id", ev.id)).error).toBeNull();
    const restored = await a.client.rpc("restore_event", {
      p_event: ev,
      p_import_id: null as unknown as string,
    });
    expect(restored.error).toBeNull();
    const after = await a.client.from("events").select().eq("id", ev.id).single();
    expect(after.data!.task_id).toBe(task.id);
  });
});

describe("task column grants", () => {
  it("refuses updating source or external_id, allows estimate_minutes and status", async () => {
    const a = await newUser("a");
    const task = (await orbitTask(a)).data!;
    for (const patch of [{ source: "canvas" }, { external_id: "x" }]) {
      const res = await a.client.from("tasks").update(patch).eq("id", task.id);
      expect(res.error?.code).toBe("42501");
    }
    const ok = await a.client
      .from("tasks")
      .update({ estimate_minutes: 90, status: "done" })
      .eq("id", task.id);
    expect(ok.error).toBeNull();
  });

  it("a Canvas upsert keeps estimate, status and area, and updates the title", async () => {
    const a = await newUser("a");
    const ownerId = a.id as UserId;
    const connection = await new SupabaseConnectionRepository(a.client).upsert(
      ownerId,
      "canvas",
      "sam@example.com",
      "2026-12-09T00:00:00Z" as Instant,
    );
    const sources = new SupabaseCalendarSourceRepository(a.client);
    await sources.upsertMany(ownerId, connection.id, [
      {
        externalId: "c1",
        name: "c1",
        color: null,
        timeZone: "UTC" as TimeZoneId,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);
    const source = (await sources.list(ownerId, connection.id))[0] as CalendarSource;
    const items = new SupabaseSyncedItemRepository(a.client);
    const now = "2026-12-09T00:00:00Z" as Instant;
    await items.upsertTasks(ownerId, source, [{ externalId: "t1", title: "Old", due: null }], now);
    const area = await a.client
      .from("life_areas")
      .insert({
        owner_id: a.id,
        name: "School",
        kind: "academics",
        color: "#112233",
        weight: 5,
        sort_order: 0,
      })
      .select()
      .single();
    expect(area.error).toBeNull();
    const set = await a.client
      .from("tasks")
      .update({ estimate_minutes: 90, status: "done", life_area_id: area.data!.id })
      .eq("external_id", "t1");
    expect(set.error).toBeNull();
    await items.upsertTasks(ownerId, source, [{ externalId: "t1", title: "New", due: null }], now);
    const row = (await a.client.from("tasks").select().eq("external_id", "t1").single()).data!;
    expect(row).toMatchObject({
      title: "New",
      estimate_minutes: 90,
      status: "done",
      life_area_id: area.data!.id,
    });
  });
});
