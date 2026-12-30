import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { occurrences } from "@/modules/events/domain/recurrence";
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

async function areaOf(user: TestUser, name: string): Promise<string> {
  const res = await user.client
    .from("life_areas")
    .insert({ owner_id: user.id, name, kind: "custom", color: "#112233", weight: 5, sort_order: 0 })
    .select("id")
    .single();
  expect(res.error).toBeNull();
  return res.data!.id;
}

function rpcArgs(
  owner: string,
  events: Record<string, unknown>[],
  imports: Record<string, unknown>[],
  replace: string[] = [],
) {
  return { p_owner: owner, p_events: events, p_imports: imports, p_replace: replace } as never;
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
    const first = await a.client.rpc("import_events", rpcArgs(a.id, events, imports));
    expect(first.error).toBeNull();
    expect(first.data).toBe(2);
    expect((await a.client.from("imports").select("id")).data).toHaveLength(2);

    // Same key under a new event id (a second sync): nothing is inserted.
    const second = await a.client.rpc(
      "import_events",
      rpcArgs(a.id, [eventRow(other)], [importRow(other, "g-series")]),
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
        a.id,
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
      rpcArgs(
        a.id,
        [{ ...eventRow(id), owner_id: b.id }],
        [{ ...importRow(id, "g1"), owner_id: b.id }],
      ),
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
      rpcArgs(a.id, [eventRow(fresh)], [importRow(fresh, "g1")], [old.id]),
    );
    expect(res.error).toBeNull();
    expect(res.data).toBe(1);
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids).toEqual([fresh]);
    const row = await a.client.from("imports").select("event_id").eq("id", imp.id).single();
    expect(row.data).toEqual({ event_id: null });
  });

  it("won't replace an unedited Orbit-made event", async () => {
    const a = await newUser("a");
    const mine = await insertSeries(a, { recurrence: null });
    const fresh = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs(a.id, [eventRow(fresh)], [importRow(fresh, "g1")], [mine.id]),
    );
    expect(res.error).toBeNull();
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids.sort()).toEqual([mine.id, fresh].sort());
  });

  it("won't replace an unedited Google import", async () => {
    const a = await newUser("a");
    const old = await insertSeries(a, { recurrence: null });
    await insertImport(a, { event_id: old.id, provider: "google" });
    const fresh = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs(a.id, [eventRow(fresh)], [importRow(fresh, "g1")], [old.id]),
    );
    expect(res.error).toBeNull();
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids.sort()).toEqual([old.id, fresh].sort());
  });

  it.each([
    [
      "timed",
      { ...timed, recurrence: "RRULE:FREQ=WEEKLY" },
      { ...timed, original_start_at: "2026-12-14T15:00:00Z" },
    ],
    [
      "all-day",
      { start_date: "2026-12-07", end_date: "2026-12-08", recurrence: "RRULE:FREQ=WEEKLY" },
      { start_date: "2026-12-14", end_date: "2026-12-15", original_start_date: "2026-12-14" },
    ],
  ])(
    "an exception under a new key for an original start already taken is recorded, not inserted (%s)",
    async (_label, seriesShape, exceptionShape) => {
      const a = await newUser("a");
      const [seriesId, excId, again] = [randomUUID(), randomUUID(), randomUUID()];
      const row = (id: string, shape: Record<string, unknown>, extra = {}) => ({
        id,
        title: "Lecture",
        ...shape,
        ...extra,
      });
      const first = await a.client.rpc(
        "import_events",
        rpcArgs(
          a.id,
          [
            row(seriesId, seriesShape),
            row(excId, exceptionShape, { recurring_event_id: seriesId, cancelled: true }),
          ],
          [importRow(seriesId, "g-series"), importRow(excId, "g-series_1")],
        ),
      );
      expect(first.error).toBeNull();
      expect(first.data).toBe(2);

      // Google sends the same occurrence under another id.
      const second = await a.client.rpc(
        "import_events",
        rpcArgs(
          a.id,
          [row(again, exceptionShape, { recurring_event_id: seriesId, title: "Moved" })],
          [importRow(again, "g-series_2")],
        ),
      );
      expect(second.error).toBeNull();
      expect(second.data).toBe(0);
      const rec = await a.client
        .from("imports")
        .select("event_id")
        .eq("external_id", "g-series_2")
        .single();
      expect(rec.data).toEqual({ event_id: null });
      expect((await a.client.from("events").select("id")).data).toHaveLength(2);
    },
  );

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
      rpcArgs(a.id, [eventRow(fresh)], [importRow(fresh, "g1")], [old.id]),
    );
    expect(res.error).toBeNull();
    const ids = (await a.client.from("events").select("id")).data!.map((r) => r.id);
    expect(ids.sort()).toEqual([old.id, fresh].sort());
  });

  it("rejects a signed-in caller naming another owner, and writes nothing", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const id = randomUUID();
    const res = await b.client.rpc(
      "import_events",
      rpcArgs(a.id, [eventRow(id)], [importRow(id, "g1")]),
    );
    expect(res.error).not.toBeNull();
    expect((await admin.from("events").select("id").eq("id", id)).data).toEqual([]);
    expect((await admin.from("imports").select("id").eq("owner_id", a.id)).data).toEqual([]);
  });

  it("is closed to anon", async () => {
    const res = await anonClient().rpc("import_events", rpcArgs(randomUUID(), [], []));
    expect(res.error).not.toBeNull();
  });
});

describe("event and import repositories", () => {
  const range = { start: "2026-12-07T00:00:00.000Z", end: "2026-12-14T00:00:00.000Z" } as never;

  async function repos(user: TestUser) {
    const { SupabaseEventRepository } = await import("@/infrastructure/db/event-repository");
    const { SupabaseImportRepository } = await import("@/infrastructure/db/import-repository");
    return {
      events: new SupabaseEventRepository(user.client),
      imports: new SupabaseImportRepository(user.client),
    };
  }

  it("listRange returns a one-off in range, a series that started before it, and the series' exception keys even when the exception moved out of range", async () => {
    const a = await newUser("a");
    const { events } = await repos(a);
    const series = await insertSeries(a, {
      start_at: "2026-11-02T15:00:00Z",
      end_at: "2026-11-02T16:00:00Z",
    });
    // Exception moved a week out of range.
    const moved = await exceptionOf(a, series.id, {
      original_start_at: "2026-12-07T15:00:00Z",
      start_at: "2026-12-30T15:00:00Z",
      end_at: "2026-12-30T16:00:00Z",
    });
    expect(moved.error).toBeNull();
    const oneOff = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "Dentist", ...timed })
      .select()
      .single();
    const got = await events.listRange(a.id as never, range);
    expect(got.events.map((e) => e.id)).toEqual([oneOff.data!.id]);
    expect(got.series.map((e) => e.id)).toEqual([series.id]);
    expect(got.series[0]!.rule).toMatchObject({ freq: "weekly", days: ["MO"] });
    expect(got.exceptionKeys).toEqual([
      { recurringEventId: series.id, originalStart: "2026-12-07T15:00:00Z" },
    ]);
  });

  it("listRange gives an imported event its origin, null for Orbit-made", async () => {
    const a = await newUser("a");
    const { events } = await repos(a);
    const made = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "Mine", ...timed })
      .select()
      .single();
    const imported = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "Theirs", ...timed })
      .select()
      .single();
    await insertImport(a, { event_id: imported.data!.id, calendar_name: "Work" });
    const got = await events.listRange(a.id as never, range);
    const byId = new Map<string, unknown>(got.events.map((e) => [e.id, e.origin]));
    expect(byId.get(made.data!.id)).toBeNull();
    expect(byId.get(imported.data!.id)).toEqual({
      provider: "google",
      calendarName: "Work",
      calendarSourceId: null,
    });
  });

  it("listAutoArea skips events with area_set_by_user", async () => {
    const a = await newUser("a");
    const { events } = await repos(a);
    const conn = await a.client
      .from("connections")
      .insert({ owner_id: a.id, provider: "google" })
      .select()
      .single();
    expect(conn.error).toBeNull();
    const src = await a.client
      .from("calendar_sources")
      .insert({ owner_id: a.id, connection_id: conn.data!.id, external_id: "cal-1", name: "Main" })
      .select()
      .single();
    expect(src.error).toBeNull();
    const auto = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "Auto", ...timed })
      .select()
      .single();
    const set = await a.client
      .from("events")
      .insert({ owner_id: a.id, title: "Set", area_set_by_user: true, ...timed })
      .select()
      .single();
    for (const e of [auto, set]) {
      await insertImport(a, { event_id: e.data!.id, calendar_source_id: src.data!.id });
    }
    const got = await events.listAutoArea(a.id as never, src.data!.id as never);
    expect(got.map((e) => e.title)).toEqual(["Auto"]);
  });

  it("commit then seen finds the key with its event id; after deleting the event, seen still finds it with eventId null", async () => {
    const a = await newUser("a");
    const { events, imports } = await repos(a);
    const id = events.newId();
    const n = await imports.commit(a.id as never, {
      events: [
        {
          id,
          timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" } as never,
          title: "Holiday",
          notes: null,
          location: null,
          meetingLink: null,
          busy: false,
          cancelled: false,
          lifeAreaId: null,
          alsoLifeAreaIds: [],
          areaGuess: null,
          areaSetByUser: false,
          taskId: null,
          rule: null,
          recurringEventId: null,
          originalStart: null,
        },
      ],
      imports: [
        {
          provider: "google",
          calendarExternalId: "cal-1",
          externalId: "e1",
          icalUid: "uid-1",
          calendarSourceId: null as never,
          calendarName: "Main",
          eventId: id,
        },
      ],
      replace: [],
    });
    expect(n).toBe(1);
    const cal = { provider: "google", calendarExternalId: "cal-1" } as const;
    expect((await imports.seen(a.id as never, cal, ["e1", "e2"])).get("e1")?.eventId).toBe(id);
    expect((await events.listAll(a.id as never)).map((e) => e.id)).toEqual([id]);
    await a.client.from("events").delete().eq("id", id);
    const after = await imports.seen(a.id as never, cal, ["e1"]);
    expect(after.get("e1")?.eventId).toBeNull();
    expect(await imports.listAll(a.id as never)).toHaveLength(1);
  });

  it("commit keeps the guessed also area and guess state", async () => {
    const a = await newUser("a");
    const { events, imports } = await repos(a);
    const area = async (name: string) =>
      (
        await a.client
          .from("life_areas")
          .insert({
            owner_id: a.id,
            name,
            kind: "custom",
            color: "#112233",
            weight: 5,
            sort_order: 0,
          })
          .select("id")
          .single()
      ).data!.id;
    const [work, friends] = [await area("Work"), await area("Friends")];
    const id = events.newId();
    await imports.commit(a.id as never, {
      events: [
        {
          id,
          timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" } as never,
          title: "Study group",
          notes: null,
          location: null,
          meetingLink: null,
          busy: true,
          cancelled: false,
          lifeAreaId: work as never,
          alsoLifeAreaIds: [friends] as never,
          areaGuess: "unsure",
          areaSetByUser: false,
          taskId: null,
          rule: null,
          recurringEventId: null,
          originalStart: null,
        },
      ],
      imports: [
        {
          provider: "google",
          calendarExternalId: "cal-1",
          externalId: "e1",
          icalUid: "uid-1",
          calendarSourceId: null as never,
          calendarName: "Main",
          eventId: id,
        },
      ],
      replace: [],
    });
    const [saved] = await events.listAll(a.id as never);
    expect(saved).toMatchObject({
      lifeAreaId: work,
      alsoLifeAreaIds: [friends],
      areaGuess: "unsure",
    });
  });

  it("Undo after delete restores all extras", async () => {
    const a = await newUser("a");
    const { events } = await repos(a);
    const [main, ...three] = await Promise.all(["Main", "X1", "X2", "X3"].map((n) => areaOf(a, n)));
    const id = events.newId();
    await events.insert(a.id as never, {
      id,
      timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" } as never,
      title: "Study group",
      notes: null,
      location: null,
      meetingLink: null,
      busy: true,
      cancelled: false,
      lifeAreaId: main as never,
      alsoLifeAreaIds: three as never,
      areaGuess: null,
      areaSetByUser: true,
      taskId: null,
      rule: null,
      recurringEventId: null,
      originalStart: null,
    });
    const row = (await events.get(id))!;
    expect([...row.alsoLifeAreaIds].sort()).toEqual([...three].sort());

    await events.remove(a.id as never, id);
    expect(
      (await admin.from("event_extra_areas").select("event_id").eq("event_id", id)).data,
    ).toEqual([]);
    await events.restore(a.id as never, row, null);
    expect([...(await events.get(id))!.alsoLifeAreaIds].sort()).toEqual([...three].sort());
  });

  it("relinkSource links only the owner's unlinked rows of that provider and calendar", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const conn = await admin
      .from("connections")
      .insert({ owner_id: a.id, provider: "google" })
      .select()
      .single();
    expect(conn.error).toBeNull();
    const sourceOf = async (external_id: string) => {
      const src = await admin
        .from("calendar_sources")
        .insert({ owner_id: a.id, connection_id: conn.data!.id, external_id, name: external_id })
        .select()
        .single();
      expect(src.error).toBeNull();
      return src.data!.id;
    };
    const [fresh, other] = [await sourceOf("cal-1"), await sourceOf("cal-2")];
    const match = await insertImport(a);
    const linked = await insertImport(a, { calendar_source_id: other });
    const otherCal = await insertImport(a, { calendar_external_id: "cal-2" });
    const canvas = await insertImport(a, { provider: "canvas" });
    const theirs = await insertImport(b);
    const { imports } = await repos(a);

    await imports.relinkSource(
      a.id as never,
      { provider: "google", calendarExternalId: "cal-1" },
      fresh as never,
    );

    const source = async (id: string) =>
      (await admin.from("imports").select("calendar_source_id").eq("id", id).single()).data!
        .calendar_source_id;
    expect(await source(match.id)).toBe(fresh);
    expect(await source(linked.id)).toBe(other);
    expect(await source(otherCal.id)).toBeNull();
    expect(await source(canvas.id)).toBeNull();
    expect(await source(theirs.id)).toBeNull();
  });

  it("seenIcalUids ignores the calendar being imported", async () => {
    const a = await newUser("a");
    const { imports } = await repos(a);
    await insertImport(a, { calendar_external_id: "cal-1", ical_uid: "u1" });
    await insertImport(a, { calendar_external_id: "cal-2", ical_uid: "u2" });
    const got = await imports.seenIcalUids(a.id as never, ["u1", "u2", "u3"], "cal-1");
    expect([...got]).toEqual(["u2"]);
  });

  it("commit through the admin client (the daily job) writes the named owner's rows", async () => {
    const a = await newUser("a");
    const { SupabaseImportRepository } = await import("@/infrastructure/db/import-repository");
    const { SupabaseEventRepository } = await import("@/infrastructure/db/event-repository");
    const id = new SupabaseEventRepository(admin).newId();
    const n = await new SupabaseImportRepository(admin).commit(a.id as never, {
      events: [
        {
          id,
          timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" } as never,
          title: "Holiday",
          notes: null,
          location: null,
          meetingLink: null,
          busy: false,
          cancelled: false,
          lifeAreaId: null,
          alsoLifeAreaIds: [],
          areaGuess: null,
          areaSetByUser: false,
          taskId: null,
          rule: null,
          recurringEventId: null,
          originalStart: null,
        },
      ],
      imports: [
        {
          provider: "google",
          calendarExternalId: "cal-1",
          externalId: "e1",
          icalUid: null,
          calendarSourceId: null as never,
          calendarName: "Main",
          eventId: id,
        },
      ],
      replace: [],
    });
    expect(n).toBe(1);
    expect((await admin.from("events").select("owner_id").eq("id", id)).data).toEqual([
      { owner_id: a.id },
    ]);
    expect((await admin.from("imports").select("owner_id").eq("event_id", id)).data).toEqual([
      { owner_id: a.id },
    ]);
  });

  it("owner B gets nothing from any of these for owner A", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const series = await insertSeries(a);
    await insertImport(a, { event_id: series.id, ical_uid: "u1", external_id: "e1" });
    const rb = await repos(b);
    const got = await rb.events.listRange(b.id as never, range);
    expect([got.events, got.series, got.exceptionKeys]).toEqual([[], [], []]);
    expect(await rb.events.listAll(b.id as never)).toEqual([]);
    expect(await rb.imports.listAll(b.id as never)).toEqual([]);
    const cal = { provider: "google", calendarExternalId: "cal-1" } as const;
    expect((await rb.imports.seen(b.id as never, cal, ["e1"])).size).toBe(0);
    expect((await rb.imports.seenIcalUids(b.id as never, ["u1"], "x")).size).toBe(0);
    // Asking as B for A's id (owner filter) also finds nothing.
    const asA = await repos(a);
    expect(await asA.events.listAll(b.id as never)).toEqual([]);
  });

  describe("automatic area writes are not edits", () => {
    async function importedUnedited(user: TestUser) {
      const row = await user.client
        .from("events")
        .insert({ owner_id: user.id, title: "Lecture", ...timed })
        .select()
        .single();
      expect(row.error).toBeNull();
      // Canvas: the only provider whose events a replace may delete.
      await insertImport(user, { event_id: row.data!.id, provider: "canvas" });
      return row.data!;
    }
    const stamps = async (user: TestUser, id: string) =>
      (await user.client.from("events").select("created_at, updated_at").eq("id", id).single())
        .data!;
    const extrasOf = async (id: string) =>
      (await admin.from("event_extra_areas").select("life_area_id").eq("event_id", id))
        .data!.map((r) => r.life_area_id)
        .sort();

    it("setAreas on an unedited imported event leaves updated_at = created_at, so a replace still works", async () => {
      const a = await newUser("a");
      const { events, imports } = await repos(a);
      const area = await a.client
        .from("life_areas")
        .insert({
          owner_id: a.id,
          name: "School",
          kind: "custom",
          color: "#112233",
          weight: 5,
          sort_order: 0,
        } as never)
        .select()
        .single();
      expect(area.error).toBeNull();
      const ev = await importedUnedited(a);
      await events.setAreas(a.id as never, [
        {
          id: ev.id as never,
          lifeAreaId: area.data!.id as never,
          alsoLifeAreaIds: [],
          guess: "confident",
        },
      ]);
      const row = await a.client.from("events").select("life_area_id").eq("id", ev.id).single();
      expect(row.data!.life_area_id).toBe(area.data!.id);
      const t = await stamps(a, ev.id);
      expect(t.updated_at).toBe(t.created_at);
      const replaced = await a.client.rpc("import_events", rpcArgs(a.id, [], [], [ev.id]));
      expect(replaced.error).toBeNull();
      expect((await a.client.from("events").select("id").eq("id", ev.id)).data).toEqual([]);
      void imports;
    });

    it("a title change still bumps updated_at", async () => {
      const a = await newUser("a");
      const ev = await importedUnedited(a);
      await a.client.from("events").update({ title: "Mine" }).eq("id", ev.id);
      const t = await stamps(a, ev.id);
      expect(t.updated_at > t.created_at).toBe(true);
    });

    it("an update that sets area_set_by_user = true is not an edit either", async () => {
      const a = await newUser("a");
      const ev = await importedUnedited(a);
      await a.client.from("events").update({ area_set_by_user: true }).eq("id", ev.id);
      const t = await stamps(a, ev.id);
      expect(t.updated_at).toBe(t.created_at);
    });

    it("guess writes never touch a user-sorted event's extras", async () => {
      const a = await newUser("a");
      const [main, x1, x2] = await Promise.all(["Main", "X1", "X2"].map((n) => areaOf(a, n)));
      const [auto, mine] = [await importedUnedited(a), await importedUnedited(a)];
      const mineBefore = await a.client
        .from("events")
        .update({ life_area_id: x1, area_set_by_user: true })
        .eq("id", mine.id);
      expect(mineBefore.error).toBeNull();
      const mineExtra = await a.client
        .from("event_extra_areas")
        .insert({ owner_id: a.id, event_id: mine.id, life_area_id: x2! });
      expect(mineExtra.error).toBeNull();
      const { SupabaseEventRepository } = await import("@/infrastructure/db/event-repository");
      // The admin client: the daily backfill.
      await new SupabaseEventRepository(admin).setAreas(
        a.id as never,
        [auto, mine].map((ev) => ({
          id: ev.id as never,
          lifeAreaId: main as never,
          alsoLifeAreaIds: [x1, x2] as never,
          guess: "unsure" as const,
        })),
      );
      expect(await extrasOf(auto.id)).toEqual([x1, x2].sort());
      expect(await extrasOf(mine.id)).toEqual([x2]);
      const t = await stamps(a, auto.id);
      expect(t.updated_at).toBe(t.created_at);
    });

    it("a guess write that fails leaves the event's main area, guess and extras as they were", async () => {
      const a = await newUser("a");
      const [m1, m2, x1] = await Promise.all(["M1", "M2", "X1"].map((n) => areaOf(a, n)));
      const ev = await importedUnedited(a);
      const set = await a.client
        .from("events")
        .update({ life_area_id: m1, area_guess: "unsure" })
        .eq("id", ev.id);
      expect(set.error).toBeNull();
      const extra = await a.client
        .from("event_extra_areas")
        .insert({ owner_id: a.id, event_id: ev.id, life_area_id: x1! });
      expect(extra.error).toBeNull();
      const { SupabaseEventRepository } = await import("@/infrastructure/db/event-repository");
      // An extra id that isn't one of the owner's areas: the foreign key refuses it mid-write.
      await expect(
        new SupabaseEventRepository(admin).setAreas(a.id as never, [
          {
            id: ev.id as never,
            lifeAreaId: m2 as never,
            alsoLifeAreaIds: [randomUUID()] as never,
            guess: "confident",
          },
        ]),
      ).rejects.toMatchObject({ code: "storage_failed" });
      const row = await admin
        .from("events")
        .select("life_area_id, area_guess")
        .eq("id", ev.id)
        .single();
      expect(row.data).toEqual({ life_area_id: m1, area_guess: "unsure" });
      expect(await extrasOf(ev.id)).toEqual([x1]);
    });

    it("set_guessed_areas refuses another owner, and an anonymous caller", async () => {
      const [a, b] = [await newUser("a"), await newUser("b")];
      const main = await areaOf(a, "Main");
      const ev = await importedUnedited(a);
      const args = {
        p_owner: a.id,
        p_updates: [
          { ids: [ev.id], life_area_id: main, extra_area_ids: [], area_guess: "confident" },
        ],
      } as never;
      const asB = await b.client.rpc("set_guessed_areas" as never, args);
      expect(asB.error?.code).toBe("42501");
      // anon has no execute grant, so Postgres stops it before the function's own 28000 check.
      const asAnon = await anonClient().rpc("set_guessed_areas" as never, args);
      expect(["42501", "28000"]).toContain(asAnon.error?.code);
      const row = await admin.from("events").select("life_area_id").eq("id", ev.id).single();
      expect(row.data!.life_area_id).toBeNull();
    });

    it("setAreas never overwrites an area the user set", async () => {
      const a = await newUser("a");
      const { events } = await repos(a);
      const ev = await importedUnedited(a);
      await a.client.from("events").update({ area_set_by_user: true }).eq("id", ev.id);
      const area = await a.client
        .from("life_areas")
        .insert({
          owner_id: a.id,
          name: "School",
          kind: "custom",
          color: "#112233",
          weight: 5,
          sort_order: 0,
        } as never)
        .select()
        .single();
      await events.setAreas(a.id as never, [
        {
          id: ev.id as never,
          lifeAreaId: area.data!.id as never,
          alsoLifeAreaIds: [],
          guess: "confident",
        },
      ]);
      const row = await a.client.from("events").select("life_area_id").eq("id", ev.id).single();
      expect(row.data!.life_area_id).toBeNull();
    });
  });

  it("exception keys string-equal the originalStart of the occurrence they replace", async () => {
    const a = await newUser("a");
    const { events } = await repos(a);
    const zone = "America/New_York" as never;
    const timedSeries = await insertSeries(a, { recurrence: "RRULE:FREQ=DAILY" });
    const allDay = await a.client
      .from("events")
      .insert({
        owner_id: a.id,
        title: "Trip",
        start_date: "2026-12-07",
        end_date: "2026-12-08",
        recurrence: "RRULE:FREQ=DAILY",
      })
      .select()
      .single();
    const far = { start_at: "2026-12-30T15:00:00Z", end_at: "2026-12-30T16:00:00Z" };
    for (const at of ["2026-12-07T15:00:00Z", "2026-12-09T15:00:00Z"]) {
      const r = await exceptionOf(a, timedSeries.id, { original_start_at: at, ...far });
      expect(r.error).toBeNull();
    }
    for (const d of ["2026-12-07", "2026-12-09"]) {
      const r = await a.client.from("events").insert({
        owner_id: a.id,
        title: "Trip",
        recurring_event_id: allDay.data!.id,
        original_start_date: d,
        start_date: "2026-12-30",
        end_date: "2026-12-31",
      });
      expect(r.error).toBeNull();
    }
    const got = await events.listRange(a.id as never, range);
    expect(got.series).toHaveLength(2);
    expect(got.exceptionKeys).toHaveLength(4);
    for (const series of got.series) {
      const occ = occurrences({ timing: series.timing, rule: series.rule! }, range, zone);
      const starts = new Set<string>(occ.map((o) => o.originalStart));
      const keys = got.exceptionKeys.filter((k) => k.recurringEventId === series.id);
      expect(keys).toHaveLength(2);
      for (const key of keys) expect(starts.has(key.originalStart)).toBe(true);
    }
  });
});

describe("meeting_link", () => {
  const ok = "https://meet.google.com/abc-defg-hij";

  it("accepts http(s) links and refuses scripts, other schemes and over-long values", async () => {
    const a = await newUser("a");
    const insert = (meeting_link: string) =>
      a.client.from("events").insert({ owner_id: a.id, title: "Call", ...timed, meeting_link });
    expect((await insert(ok)).error).toBeNull();
    const bad = [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,x",
      "ftp://x",
      `https://${"a".repeat(2049 - 8)}`,
    ];
    for (const value of bad) {
      expect((await insert(value)).error?.code).toBe("23514");
    }
  });

  it("import_events stores it", async () => {
    const a = await newUser("a");
    const id = randomUUID();
    const res = await a.client.rpc(
      "import_events",
      rpcArgs(a.id, [{ id, title: "Call", ...timed, meeting_link: ok }], []),
    );
    expect(res.error).toBeNull();
    const row = await a.client.from("events").select("meeting_link").eq("id", id).single();
    expect(row.data?.meeting_link).toBe(ok);
  });
});
