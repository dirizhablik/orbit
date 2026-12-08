import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { adminClient, anonClient, createTestUser } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const created: string[] = [];
async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  created.push(user.id);
  return user;
}

afterEach(async () => {
  const results = await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
  for (const { error } of results) {
    if (error && error.status !== 404 && error.code !== "user_not_found") throw error;
  }
});

const admin = adminClient();

const timed = {
  start_at: "2026-12-07T15:00:00Z",
  end_at: "2026-12-07T16:00:00Z",
  time_zone: "America/New_York",
};

async function insertSeries(user: TestUser, extra: Record<string, unknown> = {}) {
  const res = await user.client
    .from("events")
    .insert({
      owner_id: user.id,
      title: "Lecture",
      ...timed,
      recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO",
      ...extra,
    })
    .select()
    .single();
  expect(res.error).toBeNull();
  return res.data!;
}

function exceptionOf(user: TestUser, seriesId: string, extra: Record<string, unknown> = {}) {
  return user.client
    .from("events")
    .insert({
      owner_id: user.id,
      title: "Lecture",
      ...timed,
      recurring_event_id: seriesId,
      original_start_at: "2026-12-14T15:00:00Z",
      ...extra,
    })
    .select()
    .single();
}

async function insertImport(user: TestUser, extra: Record<string, unknown> = {}) {
  const res = await user.client
    .from("imports")
    .insert({
      owner_id: user.id,
      provider: "google",
      calendar_external_id: "cal-1",
      calendar_name: "Main",
      external_id: randomUUID(),
      ...extra,
    })
    .select()
    .single();
  expect(res.error).toBeNull();
  return res.data!;
}

function rpcArgs(
  events: Record<string, unknown>[],
  imports: Record<string, unknown>[],
  replace: string[] = [],
) {
  return { p_events: events, p_imports: imports, p_replace: replace } as never;
}

describe("Orbit-owned events", () => {
  it("an Orbit series with recurrence and an exception row can be stored and read back", async () => {
    const a = await newUser("a");
    const series = await insertSeries(a);
    const exc = await exceptionOf(a, series.id, { cancelled: true });
    expect(exc.error).toBeNull();
    const read = await a.client
      .from("events")
      .select("recurrence, recurring_event_id, original_start_at, cancelled, area_set_by_user")
      .order("recurrence", { nullsFirst: false });
    expect(read.data).toEqual([
      {
        recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO",
        recurring_event_id: null,
        original_start_at: null,
        cancelled: false,
        area_set_by_user: false,
      },
      {
        recurrence: null,
        recurring_event_id: series.id,
        original_start_at: "2026-12-14T15:00:00+00:00",
        cancelled: true,
        area_set_by_user: false,
      },
    ]);
  });

  it("an exception must point at a same-owner series", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const series = await insertSeries(a);
    const res = await exceptionOf(b, series.id);
    expect(res.error?.code).toBe("23503");
  });

  it("a row can't have both recurrence and recurring_event_id", async () => {
    const a = await newUser("a");
    const series = await insertSeries(a);
    const res = await exceptionOf(a, series.id, { recurrence: "RRULE:FREQ=DAILY" });
    expect(res.error?.code).toBe("23514");
  });

  it("an exception has exactly one original start, and a plain event has none", async () => {
    const a = await newUser("a");
    const series = await insertSeries(a);
    const none = await exceptionOf(a, series.id, { original_start_at: null });
    expect(none.error?.code).toBe("23514");
    const both = await exceptionOf(a, series.id, { original_start_date: "2026-12-14" });
    expect(both.error?.code).toBe("23514");
    const orphan = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "x", ...timed, original_start_at: timed.start_at });
    expect(orphan.error?.code).toBe("23514");
  });

  it("two exceptions can't claim the same original start", async () => {
    const a = await newUser("a");
    const series = await insertSeries(a);
    expect((await exceptionOf(a, series.id)).error).toBeNull();
    expect((await exceptionOf(a, series.id)).error?.code).toBe("23505");
  });

  it("deleting a series deletes its exceptions", async () => {
    const a = await newUser("a");
    const series = await insertSeries(a);
    expect((await exceptionOf(a, series.id)).error).toBeNull();
    expect((await a.client.from("events").delete().eq("id", series.id)).error).toBeNull();
    const left = await admin.from("events").select("id").eq("owner_id", a.id);
    expect(left.data).toEqual([]);
  });
});

describe("imports", () => {
  it("deleting an event keeps its imports row with event_id null", async () => {
    const a = await newUser("a");
    const ev = await insertSeries(a);
    const imp = await insertImport(a, { event_id: ev.id });
    expect((await a.client.from("events").delete().eq("id", ev.id)).error).toBeNull();
    const row = await a.client.from("imports").select("event_id").eq("id", imp.id).single();
    expect(row.data).toEqual({ event_id: null });
  });

  it("deleting the user deletes their imports rows", async () => {
    const a = await newUser("a");
    await insertImport(a);
    expect((await admin.auth.admin.deleteUser(a.id)).error).toBeNull();
    const rows = await admin.from("imports").select("id").eq("owner_id", a.id);
    expect(rows.data).toEqual([]);
  });

  it("owner B can't read, insert for, update or delete owner A's rows", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const imp = await insertImport(a);

    const read = await b.client.from("imports").select("*");
    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);

    const insert = await b.client.from("imports").insert({
      owner_id: a.id,
      provider: "google",
      calendar_external_id: "c",
      calendar_name: "x",
      external_id: "e",
    });
    expect(insert.error).not.toBeNull();

    const upd = await b.client
      .from("imports")
      .update({ calendar_name: "hacked" })
      .eq("id", imp.id)
      .select();
    expect(upd.error !== null || upd.data!.length === 0).toBe(true);

    const del = await b.client.from("imports").delete().eq("id", imp.id).select();
    expect(del.error !== null || del.data!.length === 0).toBe(true);

    const still = await admin.from("imports").select("calendar_name").eq("id", imp.id);
    expect(still.data).toEqual([{ calendar_name: "Main" }]);
  });

  it("the owner can't rewrite the key columns of an imports row", async () => {
    const a = await newUser("a");
    const imp = await insertImport(a);
    const res = await a.client.from("imports").update({ external_id: "other" }).eq("id", imp.id);
    expect(res.error).not.toBeNull();
  });

  it("an imports row can't point at another user's event", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const ev = await insertSeries(a);
    const res = await b.client.from("imports").insert({
      owner_id: b.id,
      provider: "google",
      calendar_external_id: "c",
      calendar_name: "x",
      external_id: "e",
      event_id: ev.id,
    });
    expect(res.error?.code).toBe("23503");
  });
});

describe("import_events", () => {
  const importRow = (event_id: string | null, external_id: string) => ({
    provider: "google",
    calendar_external_id: "cal-1",
    calendar_name: "Main",
    external_id,
    event_id,
  });
  const eventRow = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: "Lecture",
    ...timed,
    ...extra,
  });

  it("writes events and imports together; a duplicate imports key inserts no event", async () => {
    const a = await newUser("a");
    const [seriesId, excId, other] = [randomUUID(), randomUUID(), randomUUID()];
    // Exception listed first: the function must insert the series before it.
    const events = [
      eventRow(excId, { recurring_event_id: seriesId, original_start_at: "2026-12-14T15:00:00Z" }),
      eventRow(seriesId, { recurrence: "RRULE:FREQ=WEEKLY" }),
    ];
    const imports = [importRow(seriesId, "g-series"), importRow(excId, "g-exc")];
    const first = await a.client.rpc("import_events", rpcArgs(events, imports));
    expect(first.error).toBeNull();
    expect(first.data).toBe(2);
    expect((await a.client.from("imports").select("id")).data).toHaveLength(2);

    // Same key under a new event id (a second sync): nothing is inserted.
    const second = await a.client.rpc(
      "import_events",
      rpcArgs([eventRow(other)], [importRow(other, "g-series")]),
    );
    expect(second.error).toBeNull();
    expect(second.data).toBe(0);
    expect((await a.client.from("events").select("id")).data).toHaveLength(2);
    expect((await a.client.from("imports").select("id")).data).toHaveLength(2);
  });

  it("rolls everything back when one row is invalid", async () => {
    const a = await newUser("a");
    const [good, bad] = [randomUUID(), randomUUID()];
    const res = await a.client.rpc(
      "import_events",
      rpcArgs(
        [eventRow(good), eventRow(bad, { end_at: timed.start_at })],
        [importRow(good, "g1"), importRow(bad, "g2")],
      ),
    );
    expect(res.error).not.toBeNull();
    expect((await a.client.from("events").select("id")).data).toEqual([]);
    expect((await a.client.from("imports").select("id")).data).toEqual([]);
  });

  it("won't write rows for another owner", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const id = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs([{ ...eventRow(id), owner_id: b.id }], [{ ...importRow(id, "g1"), owner_id: b.id }]),
    );
    // The function forces owner_id to the caller.
    expect(res.error).toBeNull();
    const rows = await admin.from("events").select("owner_id").eq("id", id);
    expect(rows.data).toEqual([{ owner_id: a.id }]);
  });

  it("replaces an unedited event and keeps its imports row with event_id null", async () => {
    const a = await newUser("a");
    const old = await insertSeries(a, { recurrence: null });
    const imp = await insertImport(a, { event_id: old.id, provider: "canvas" });
    const fresh = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs([eventRow(fresh)], [importRow(fresh, "g1")], [old.id]),
    );
    expect(res.error).toBeNull();
    expect(res.data).toBe(1);
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids).toEqual([fresh]);
    const row = await a.client.from("imports").select("event_id").eq("id", imp.id).single();
    expect(row.data).toEqual({ event_id: null });
  });

  it("won't replace an edited event", async () => {
    const a = await newUser("a");
    const old = await insertSeries(a, { recurrence: null });
    const edit = await a.client.from("events").update({ title: "Mine" }).eq("id", old.id);
    expect(edit.error).toBeNull();
    // Force updated_at past created_at even if the clock didn't tick inside one transaction.
    await admin.from("events").update({ updated_at: "2099-01-01T00:00:00Z" }).eq("id", old.id);
    const fresh = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs([eventRow(fresh)], [importRow(fresh, "g1")], [old.id]),
    );
    expect(res.error).toBeNull();
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids.sort()).toEqual([old.id, fresh].sort());
  });

  it("is closed to anon", async () => {
    const res = await anonClient().rpc("import_events", rpcArgs([], []));
    expect(res.error).not.toBeNull();
  });
});
