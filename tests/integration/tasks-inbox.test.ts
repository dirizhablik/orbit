import { afterEach, describe, expect, it } from "vitest";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { getCalendar } from "@/modules/integrations/application/views";
import type { CalendarSource } from "@/modules/integrations/domain";
import type { Instant, LocalDate, TaskId, TimeZoneId, UserId } from "@/modules/shared/domain";
import { adminClient, anonClient, createTestUser } from "./helpers";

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

/** A Canvas connection with one feed, through the repositories. */
async function canvasSource(user: TestUser): Promise<CalendarSource> {
  const ownerId = user.id as UserId;
  const connection = await new SupabaseConnectionRepository(user.client).upsert(
    ownerId,
    "canvas",
    "sam@example.com",
    "2026-12-09T00:00:00Z" as Instant,
  );
  const sources = new SupabaseCalendarSourceRepository(user.client);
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
  return (await sources.list(ownerId, connection.id))[0] as CalendarSource;
}

describe("upsert_synced_tasks", () => {
  const row = (source: CalendarSource, extra: Record<string, unknown> = {}) => ({
    calendar_source_id: source.id,
    external_id: "t1",
    title: "Problem set",
    ...extra,
  });

  it("is closed to anon", async () => {
    const a = await newUser("a");
    const source = await canvasSource(a);
    const res = await anonClient().rpc("upsert_synced_tasks", { p_rows: [row(source)] });
    expect(res.error?.code).toBe("42501");
  });

  it("refuses another owner's calendar source", async () => {
    const a = await newUser("a");
    const b = await newUser("b");
    const source = await canvasSource(a);
    const res = await b.client.rpc("upsert_synced_tasks", { p_rows: [row(source)] });
    expect(res.error?.code).toBe("23503");
    expect((await adminClient().from("tasks").select("id").eq("owner_id", b.id)).data).toEqual([]);
  });

  it("ignores a payload owner_id: the owner is the caller", async () => {
    const a = await newUser("a");
    const b = await newUser("b");
    const source = await canvasSource(a);
    const res = await a.client.rpc("upsert_synced_tasks", {
      p_rows: [row(source, { owner_id: b.id })],
    });
    expect(res.error).toBeNull();
    const { data } = await adminClient().from("tasks").select("owner_id").eq("external_id", "t1");
    expect(data).toEqual([{ owner_id: a.id }]);
  });
});

describe("linked task loading", () => {
  it("listByIds returns the owner's tasks only, even under the service role", async () => {
    const a = await newUser("a");
    const b = await newUser("b");
    const mine = (await orbitTask(a)).data!;
    const theirs = (await orbitTask(b)).data!;
    const ids = [mine.id, theirs.id] as TaskId[];
    for (const db of [a.client, adminClient()]) {
      const found = await new SupabaseSyncedItemRepository(db).listByIds(a.id as UserId, ids);
      expect(found.map((t) => t.id)).toEqual([mine.id]);
    }
  });

  it("getCalendar links a block to its Orbit task", async () => {
    const a = await newUser("a");
    const task = (await orbitTask(a)).data!;
    const ev = await a.client
      .from("events")
      .insert(eventRow(a.id, { task_id: task.id }))
      .select("id")
      .single();
    expect(ev.error).toBeNull();
    const db = a.client;
    const view = await getCalendar(
      { kind: "user", userId: a.id as UserId },
      { from: "2026-12-11" as LocalDate, to: "2026-12-14" as LocalDate },
      "2026-12-09T00:00:00Z" as Instant,
      {
        profiles: new SupabaseProfileRepository(db),
        areas: new SupabaseLifeAreaRepository(db),
        connections: new SupabaseConnectionRepository(db),
        sources: new SupabaseCalendarSourceRepository(db),
        items: new SupabaseSyncedItemRepository(db),
        events: new SupabaseEventRepository(db),
      },
    );
    const block = view.days.flatMap((d) => d.timed).find((i) => i.key === `event:${ev.data!.id}`);
    expect(block?.task).toMatchObject({ id: task.id, done: false });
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
    const source = await canvasSource(a);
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
