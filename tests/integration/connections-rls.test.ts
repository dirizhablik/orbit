import { afterEach, describe, expect, it } from "vitest";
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

const admin = adminClient();

// Seeds one full chain for an owner through the admin client.
async function seed(owner_id: string) {
  const conn = await admin
    .from("connections")
    .insert({ owner_id, provider: "canvas" })
    .select()
    .single();
  expect(conn.error).toBeNull();
  const connection_id = conn.data!.id;
  const secret = await admin.from("connection_secrets").insert({
    connection_id,
    owner_id,
    ciphertext: "\\x01",
    iv: "\\x02",
    auth_tag: "\\x03",
    key_version: 1,
  });
  expect(secret.error).toBeNull();
  const src = await admin
    .from("calendar_sources")
    .insert({ owner_id, connection_id, external_id: "cal-1", name: "Main", time_zone: "UTC" })
    .select()
    .single();
  expect(src.error).toBeNull();
  const calendar_source_id = src.data!.id;
  const ev = await admin
    .from("events")
    .insert({
      owner_id,
      source: "canvas",
      calendar_source_id,
      external_id: "e1",
      title: "Lecture",
      start_at: "2026-12-07T10:00:00Z",
      end_at: "2026-12-07T11:00:00Z",
      time_zone: "UTC",
    })
    .select()
    .single();
  expect(ev.error).toBeNull();
  const task = await admin
    .from("tasks")
    .insert({ owner_id, title: "Essay", source: "canvas", calendar_source_id, external_id: "t1" })
    .select()
    .single();
  expect(task.error).toBeNull();
  return { connection_id, calendar_source_id, event_id: ev.data!.id, task_id: task.data!.id };
}

describe("connections and synced items", () => {
  it("owners read and write only their own connections, sources, events and tasks", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    await seed(a.id);

    for (const table of ["connections", "calendar_sources", "events", "tasks"] as const) {
      const read = await b.client.from(table).select("*");
      expect(read.error).toBeNull();
      expect(read.data).toEqual([]);
    }

    const insert = await b.client
      .from("connections")
      .insert({ owner_id: a.id, provider: "canvas" });
    expect(insert.error).not.toBeNull();
    const own = await b.client.from("connections").insert({ owner_id: b.id, provider: "canvas" });
    expect(own.error).toBeNull();
    const ev = await b.client.from("events").insert({
      owner_id: a.id,
      source: "orbit",
      title: "x",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
    });
    expect(ev.error).not.toBeNull();
    const task = await b.client
      .from("tasks")
      .insert({ owner_id: a.id, title: "x", source: "orbit" });
    expect(task.error).not.toBeNull();
  });

  it("moving a synced row to another owner is rejected", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { event_id, task_id, connection_id, calendar_source_id } = await seed(a.id);
    const ev = await a.client.from("events").update({ owner_id: b.id }).eq("id", event_id).select();
    expect(ev.error).not.toBeNull();
    const t = await a.client.from("tasks").update({ owner_id: b.id }).eq("id", task_id).select();
    expect(t.error).not.toBeNull();
    const c = await a.client.from("connections").update({ owner_id: b.id }).eq("id", connection_id);
    expect(c.error).not.toBeNull();
    const s = await a.client
      .from("calendar_sources")
      .update({ owner_id: b.id })
      .eq("id", calendar_source_id);
    expect(s.error).not.toBeNull();
  });

  it("connection_secrets is closed to signed-in users", async () => {
    const a = await newUser("a");
    const { connection_id } = await seed(a.id);

    const sel = await a.client.from("connection_secrets").select("*");
    expect(sel.error !== null || sel.data!.length === 0).toBe(true);
    const ins = await a.client.from("connection_secrets").insert({
      connection_id,
      owner_id: a.id,
      ciphertext: "\\x01",
      iv: "\\x02",
      auth_tag: "\\x03",
      key_version: 1,
    });
    expect(ins.error).not.toBeNull();
    const upd = await a.client
      .from("connection_secrets")
      .update({ key_version: 2 })
      .eq("connection_id", connection_id)
      .select();
    expect(upd.error !== null || upd.data!.length === 0).toBe(true);
    const del = await a.client
      .from("connection_secrets")
      .delete()
      .eq("connection_id", connection_id)
      .select();
    expect(del.error !== null || del.data!.length === 0).toBe(true);

    const viaAdmin = await admin.from("connection_secrets").select("*").eq("owner_id", a.id);
    expect(viaAdmin.error).toBeNull();
    expect(viaAdmin.data).toHaveLength(1);
  });

  it("a source row pointing at another user's connection is rejected", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { connection_id } = await seed(b.id);
    const res = await a.client
      .from("calendar_sources")
      .insert({ owner_id: a.id, connection_id, external_id: "x", name: "x" });
    expect(res.error?.code).toBe("23503");
  });

  it("an event pointing at another user's calendar source is rejected", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { calendar_source_id } = await seed(b.id);
    const res = await a.client.from("events").insert({
      owner_id: a.id,
      source: "canvas",
      calendar_source_id,
      external_id: "x",
      title: "x",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
    });
    expect(res.error?.code).toBe("23503");
  });

  it("a synced event without external_id is rejected", async () => {
    const a = await newUser("a");
    const { calendar_source_id } = await seed(a.id);
    const res = await a.client.from("events").insert({
      owner_id: a.id,
      source: "canvas",
      calendar_source_id,
      title: "x",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
    });
    expect(res.error?.code).toBe("23514");
  });

  it("deleting a life area nulls the event's area but keeps the row and owner", async () => {
    const a = await newUser("a");
    const area = await a.client
      .from("life_areas")
      .insert({
        owner_id: a.id,
        name: "School",
        kind: "academics",
        color: "#4f46e5",
        weight: 5,
        sort_order: 0,
      })
      .select()
      .single();
    const ev = await a.client
      .from("events")
      .insert({
        owner_id: a.id,
        source: "orbit",
        title: "x",
        start_date: "2026-12-07",
        end_date: "2026-12-08",
        life_area_id: area.data!.id,
      })
      .select()
      .single();
    expect(ev.error).toBeNull();
    expect((await a.client.from("life_areas").delete().eq("id", area.data!.id)).error).toBeNull();
    const after = await a.client
      .from("events")
      .select("owner_id, life_area_id")
      .eq("id", ev.data!.id);
    expect(after.data).toEqual([{ owner_id: a.id, life_area_id: null }]);
  });

  it("an event row has exactly one timing shape", async () => {
    const a = await newUser("a");
    const base = { owner_id: a.id, source: "orbit", title: "x" };
    const both = await a.client.from("events").insert({
      ...base,
      start_at: "2026-12-07T10:00:00Z",
      end_at: "2026-12-07T11:00:00Z",
      time_zone: "UTC",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
    });
    expect(both.error?.code).toBe("23514");
    const none = await a.client.from("events").insert(base);
    expect(none.error?.code).toBe("23514");
    const backwards = await a.client.from("events").insert({
      ...base,
      start_at: "2026-12-07T11:00:00Z",
      end_at: "2026-12-07T10:00:00Z",
      time_zone: "UTC",
    });
    expect(backwards.error?.code).toBe("23514");
    const ok = await a.client
      .from("events")
      .insert({ ...base, start_date: "2026-12-07", end_date: "2026-12-08" });
    expect(ok.error).toBeNull();
  });

  it("a task has at most one due shape", async () => {
    const a = await newUser("a");
    const base = { owner_id: a.id, title: "x", source: "orbit" };
    const both = await a.client.from("tasks").insert({
      ...base,
      due_at: "2026-12-07T10:00:00Z",
      due_date: "2026-12-07",
      due_time_zone: "UTC",
    });
    expect(both.error?.code).toBe("23514");
    const dateOnly = await a.client.from("tasks").insert({ ...base, due_date: "2026-12-07" });
    expect(dateOnly.error?.code).toBe("23514");
    expect((await a.client.from("tasks").insert(base)).error).toBeNull();
    const dated = await a.client
      .from("tasks")
      .insert({ ...base, due_date: "2026-12-07", due_time_zone: "America/New_York" });
    expect(dated.error).toBeNull();
  });

  it("deleting a connection removes its sources, events and tasks", async () => {
    const a = await newUser("a");
    const ids = await seed(a.id);
    const del = await a.client.from("connections").delete().eq("id", ids.connection_id);
    expect(del.error).toBeNull();
    for (const table of ["calendar_sources", "events", "tasks"] as const) {
      const { data } = await admin.from(table).select("id").eq("owner_id", a.id);
      expect(data).toEqual([]);
    }
    const secrets = await admin
      .from("connection_secrets")
      .select("connection_id")
      .eq("owner_id", a.id);
    expect(secrets.data).toEqual([]);
  });

  it("deleting the user removes connections, secrets, sources, events and tasks", async () => {
    const a = await newUser("a");
    await seed(a.id);
    const { error } = await admin.auth.admin.deleteUser(a.id);
    expect(error).toBeNull();
    for (const table of [
      "connections",
      "connection_secrets",
      "calendar_sources",
      "events",
      "tasks",
    ] as const) {
      const { data } = await admin.from(table).select("owner_id").eq("owner_id", a.id);
      expect(data).toEqual([]);
    }
  });

  it("a signed-in user can't change created_at on their profile or areas", async () => {
    const a = await newUser("a");
    const area = await a.client
      .from("life_areas")
      .insert({
        owner_id: a.id,
        name: "School",
        kind: "academics",
        color: "#4f46e5",
        weight: 5,
        sort_order: 0,
      })
      .select()
      .single();
    expect(area.error).toBeNull();
    const epoch = "2000-01-01T00:00:00Z";
    const p = await a.client.from("profiles").update({ created_at: epoch }).eq("id", a.id);
    expect(p.error).not.toBeNull();
    const l = await a.client
      .from("life_areas")
      .update({ created_at: epoch })
      .eq("id", area.data!.id);
    expect(l.error).not.toBeNull();
  });
});
