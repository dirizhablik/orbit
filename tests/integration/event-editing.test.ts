import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { createEvent, deleteEvent, undoEdit, updateEvent } from "@/modules/events/application";
import type { RestorableEvent } from "@/modules/events/domain";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import {
  DomainError,
  TimeZoneIdSchema,
  type EventId,
  type Instant,
  type LifeAreaId,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import { adminClient, createTestUser, guessingDeps } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const admin = adminClient();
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

const owner = (user: TestUser) => user.id as UserId;
const repo = (user: TestUser) => new SupabaseEventRepository(user.client);

function oneOff(id: EventId, extra: Partial<NewEvent> = {}): NewEvent {
  return {
    id,
    timing: {
      kind: "timed",
      start: "2026-12-07T15:00:00Z" as Instant,
      end: "2026-12-07T16:00:00Z" as Instant,
      timeZone: "America/New_York" as never,
    },
    title: "Lecture",
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    alsoLifeAreaIds: [],
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    ...extra,
  };
}

async function insertOneOff(user: TestUser, extra: Partial<NewEvent> = {}) {
  const r = repo(user);
  const id = r.newId();
  await r.insert(owner(user), oneOff(id, extra));
  return id;
}

async function newArea(user: TestUser, name = "School"): Promise<LifeAreaId> {
  const res = await user.client
    .from("life_areas")
    .insert({
      owner_id: user.id,
      name,
      kind: "custom",
      color: "#112233",
      weight: 5,
      sort_order: 0,
    } as never)
    .select("id")
    .single();
  expect(res.error).toBeNull();
  return res.data!.id as LifeAreaId;
}

const rawRow = async (id: string) =>
  (await admin.from("events").select("*").eq("id", id).maybeSingle()).data;
const importRowOf = async (id: string) =>
  (await admin.from("imports").select("*").eq("id", id).single()).data!;

function restorable(row: NonNullable<Awaited<ReturnType<SupabaseEventRepository["get"]>>>) {
  const { id, timing, title, notes, location, meetingLink, busy, cancelled } = row;
  const { lifeAreaId, alsoLifeAreaIds, areaGuess, areaSetByUser, taskId, createdAt } = row;
  return {
    id,
    timing,
    title,
    notes,
    location,
    meetingLink,
    busy,
    cancelled,
    lifeAreaId,
    alsoLifeAreaIds,
    areaGuess,
    areaSetByUser,
    taskId,
    createdAt,
  } satisfies RestorableEvent;
}

const importArgs = (
  ownerId: string,
  events: Record<string, unknown>[],
  imports: Record<string, unknown>[],
  replace: string[] = [],
) => ({ p_owner: ownerId, p_events: events, p_imports: imports, p_replace: replace }) as never;

const eventJson = (id: string, title = "Essay due") => ({
  id,
  title,
  start_at: "2026-12-10T05:00:00Z",
  end_at: "2026-12-10T05:30:00Z",
  time_zone: "America/New_York",
});
const importJson = (eventId: string, provider: "canvas" | "google", externalId: string) => ({
  provider,
  calendar_external_id: `${provider}-cal`,
  calendar_name: provider,
  external_id: externalId,
  ical_uid: "essay-uid",
  event_id: eventId,
});

/** A Canvas copy imported through import_events; returns its event id and imports row id. */
async function importCanvas(user: TestUser) {
  const id = randomUUID();
  const res = await user.client.rpc(
    "import_events",
    importArgs(user.id, [eventJson(id)], [importJson(id, "canvas", "c-1")]),
  );
  expect(res.error).toBeNull();
  const imp = await user.client.from("imports").select("id").eq("event_id", id).single();
  return { id: id as EventId, importId: imp.data!.id };
}

/** Google's twin of the Canvas copy, asking import_events to replace `replaceId`. */
async function importGoogleTwin(user: TestUser, replaceId: string) {
  const twin = randomUUID();
  const res = await user.client.rpc(
    "import_events",
    importArgs(user.id, [eventJson(twin)], [importJson(twin, "google", "g-1")], [replaceId]),
  );
  expect(res.error).toBeNull();
}

describe("event edit repository", () => {
  it("B can't get, update, remove or restore A's event, and A's row is unchanged", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const id = await insertOneOff(a);
    const before = await rawRow(id);
    const rb = repo(b);

    expect(await rb.get(id)).toBeNull();
    await expect(rb.update(owner(b), id, { title: "Mine" })).rejects.toMatchObject({
      code: "not_found",
    });
    // Asking with A's owner id is still scoped by RLS to B's session.
    await expect(rb.update(owner(a), id, { title: "Mine" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(rb.remove(owner(b), id)).rejects.toMatchObject({ code: "not_found" });
    await expect(rb.remove(owner(a), id)).rejects.toMatchObject({ code: "not_found" });
    const asA = (await repo(a).get(id))!;
    await expect(rb.restore(owner(b), restorable(asA), null)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await rawRow(id)).toEqual(before);
  });

  it("get returns the row with its owner and canonical instants", async () => {
    const a = await newUser("a");
    const id = await insertOneOff(a);
    const got = await repo(a).get(id);
    expect(got).toMatchObject({
      id,
      ownerId: a.id,
      timing: { kind: "timed", start: "2026-12-07T15:00:00Z", end: "2026-12-07T16:00:00Z" },
    });
    expect(got!.createdAt).toMatch(/Z$/);
    expect(await repo(a).get(randomUUID() as EventId)).toBeNull();
  });

  it("an update of the title only counts as an edit", async () => {
    const a = await newUser("a");
    const id = await insertOneOff(a);
    await repo(a).update(owner(a), id, { title: "Seminar" });
    const row = (await rawRow(id))!;
    expect(row.title).toBe("Seminar");
    expect(row.updated_at > row.created_at).toBe(true);
  });

  it("an update of the area only, set by the user, is not an edit", async () => {
    const a = await newUser("a");
    const area = await newArea(a);
    const id = await insertOneOff(a);
    await repo(a).update(owner(a), id, { lifeAreaId: area, areaSetByUser: true });
    const row = (await rawRow(id))!;
    expect([row.life_area_id, row.area_set_by_user]).toEqual([area, true]);
    expect(row.updated_at).toBe(row.created_at);
  });

  it("a timing update writes the new kind and clears the other kind's columns", async () => {
    const a = await newUser("a");
    const id = await insertOneOff(a);
    await repo(a).update(owner(a), id, {
      timing: { kind: "all_day", startDate: "2026-12-07" as never, endDate: "2026-12-08" as never },
    });
    const row = (await rawRow(id))!;
    expect(row).toMatchObject({
      start_at: null,
      end_at: null,
      time_zone: null,
      start_date: "2026-12-07",
      end_date: "2026-12-08",
    });
  });

  it("an undo-style update setting another user's area fails and changes nothing", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const theirs = await newArea(b);
    const id = await insertOneOff(a);
    const before = await rawRow(id);
    await expect(
      repo(a).update(owner(a), id, { lifeAreaId: theirs, areaSetByUser: true }),
    ).rejects.toMatchObject({ code: "storage_failed" });
    expect(await rawRow(id)).toEqual(before);
  });

  it("an editor save whose extras fail changes nothing on the row", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const [main, other, x] = [
      await newArea(a, "Main"),
      await newArea(a, "Other"),
      await newArea(a, "X"),
    ];
    const theirs = await newArea(b);
    const id = await insertOneOff(a, { lifeAreaId: main, alsoLifeAreaIds: [x] });
    const before = await rawRow(id);

    await expect(
      repo(a).update(owner(a), id, {
        title: "Renamed",
        lifeAreaId: x,
        alsoLifeAreaIds: [other, theirs],
        areaSetByUser: true,
      }),
    ).rejects.toBeInstanceOf(DomainError);
    expect(await rawRow(id)).toEqual(before);
    expect((await repo(a).get(id))!.alsoLifeAreaIds).toEqual([x]);
  });

  it("a new event with extras is created whole or not at all", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const [main, x] = [await newArea(a, "Main"), await newArea(a, "X")];
    const theirs = await newArea(b);
    const r = repo(a);

    const bad = r.newId();
    await expect(
      r.insert(owner(a), oneOff(bad, { lifeAreaId: main, alsoLifeAreaIds: [x, theirs] })),
    ).rejects.toBeInstanceOf(DomainError);
    expect(await rawRow(bad)).toBeNull();

    const good = await insertOneOff(a, { lifeAreaId: main, alsoLifeAreaIds: [x] });
    const row = (await r.get(good))!;
    expect(row.alsoLifeAreaIds).toEqual([x]);
    // A new event is unedited: the stamps stay equal.
    expect(row.updatedAt).toBe(row.createdAt);
  });

  it("a deleted Canvas copy keeps its imports row; restore brings it back, linked and edited", async () => {
    const a = await newUser("a");
    const r = repo(a);
    const { id, importId } = await importCanvas(a);
    const row = (await r.get(id))!;
    expect(await r.importIdOf(owner(a), id)).toBe(importId);

    await r.remove(owner(a), id);
    expect(await rawRow(id)).toBeNull();
    expect((await importRowOf(importId)).event_id).toBeNull();

    await r.restore(owner(a), restorable(row), importId);
    const back = (await rawRow(id))!;
    expect(back.owner_id).toBe(a.id);
    expect(back.title).toBe("Essay due");
    expect(back.updated_at > back.created_at).toBe(true);
    expect((await importRowOf(importId)).event_id).toBe(id);
  });

  it("restore never re-links another user's imports row", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { id, importId } = await importCanvas(a);
    await repo(a).remove(owner(a), id);
    const before = await importRowOf(importId);

    const rb = repo(b);
    const mine = await insertOneOff(b);
    const row = (await rb.get(mine))!;
    await rb.remove(owner(b), mine);
    await rb.restore(owner(b), restorable(row), importId);

    expect(await importRowOf(importId)).toEqual(before);
    expect((await rawRow(mine))!.owner_id).toBe(b.id);
  });

  it("restore ignores an owner_id smuggled into the event JSON", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const id = randomUUID();
    const res = await b.client.rpc("restore_event", {
      p_event: {
        ...eventJson(id),
        busy: true,
        cancelled: false,
        area_set_by_user: false,
        owner_id: a.id,
        created_at: "2026-12-01T00:00:00Z",
      },
      p_import_id: null,
    } as never);
    expect(res.error).toBeNull();
    expect((await rawRow(id))!.owner_id).toBe(b.id);
  });

  it("an edited Canvas copy is not replaced by its Google twin", async () => {
    const a = await newUser("a");
    const { id } = await importCanvas(a);
    await repo(a).update(owner(a), id, { title: "My essay" });
    await importGoogleTwin(a, id);
    expect((await rawRow(id))!.title).toBe("My essay");
  });

  it("a restored Canvas copy is not replaced by a later Google import of its twin", async () => {
    const a = await newUser("a");
    const r = repo(a);
    const { id, importId } = await importCanvas(a);
    const row = (await r.get(id))!;
    await r.remove(owner(a), id);
    await r.restore(owner(a), restorable(row), importId);

    await importGoogleTwin(a, id);
    expect(await rawRow(id)).not.toBeNull();
    expect((await importRowOf(importId)).event_id).toBe(id);
  });

  describe("exceptions", () => {
    async function withSeries(user: TestUser) {
      const r = repo(user);
      const seriesId = await insertOneOff(user, {
        rule: {
          freq: "weekly",
          interval: 1,
          days: ["MO"],
          weekStart: "MO",
          end: { kind: "never" },
        },
      });
      const exception = (id: EventId) =>
        oneOff(id, {
          timing: {
            kind: "timed",
            start: "2026-12-14T16:00:00Z" as Instant,
            end: "2026-12-14T17:00:00Z" as Instant,
            timeZone: "America/New_York" as never,
          },
          recurringEventId: seriesId,
          originalStart: "2026-12-14T15:00:00Z" as Instant,
        });
      return { r, seriesId, exception };
    }

    it("findException matches an instant given with Z or +00:00 and returns it canonical", async () => {
      const a = await newUser("a");
      const { r, seriesId, exception } = await withSeries(a);
      const id = r.newId();
      await r.insert(owner(a), exception(id));
      for (const start of ["2026-12-14T15:00:00Z", "2026-12-14T15:00:00+00:00"]) {
        const found = await r.findException(owner(a), seriesId, start as Instant);
        expect(found).toMatchObject({ id, originalStart: "2026-12-14T15:00:00Z" });
      }
      expect(
        await r.findException(owner(a), seriesId, "2026-12-21T15:00:00Z" as Instant),
      ).toBeNull();
    });

    it("a second exception for the same slot is a conflict", async () => {
      const a = await newUser("a");
      const { r, exception } = await withSeries(a);
      await r.insert(owner(a), exception(r.newId()));
      await expect(r.insert(owner(a), exception(r.newId()))).rejects.toMatchObject({
        code: "conflict",
      });
    });
  });

  describe("applySeriesWrites", () => {
    const daily = { freq: "daily", interval: 1, end: { kind: "never" } } as const;
    const at = (day: number, hour = 15) =>
      `2026-12-${String(day).padStart(2, "0")}T${hour}:00:00Z` as Instant;
    const timing = (day: number, hour = 15) =>
      ({
        kind: "timed",
        start: at(day, hour),
        end: at(day, hour + 1),
        timeZone: "America/New_York" as never,
      }) as const;
    const exceptionOf = (id: EventId, seriesId: EventId, slot: number, day = slot) =>
      oneOff(id, {
        timing: timing(day),
        recurringEventId: seriesId,
        originalStart: at(slot),
      });
    const db = (user: TestUser) => ({ r: repo(user), id: owner(user) });

    async function seriesWith(user: TestUser, slots: number[]) {
      const { r, id } = db(user);
      const seriesId = await insertOneOff(user, { timing: timing(8), rule: daily });
      const ids = new Map<number, EventId>();
      for (const slot of slots) {
        const e = r.newId();
        ids.set(slot, e);
        await r.insert(id, exceptionOf(e, seriesId, slot));
      }
      return { r, seriesId, ids };
    }

    it("applies an insert, update and delete list in one transaction", async () => {
      const a = await newUser("a");
      const { r, seriesId, ids } = await seriesWith(a, [9, 10]);
      const fresh = r.newId();
      await r.applySeriesWrites(owner(a), [
        { op: "insert", row: oneOff(fresh, { title: "New", timing: timing(20), rule: daily }) },
        {
          op: "update",
          id: seriesId,
          fields: { title: "Renamed", rule: { ...daily, end: { kind: "count", count: 3 } } },
        },
        { op: "delete", id: ids.get(9)! },
      ]);
      expect(await rawRow(fresh)).toMatchObject({
        title: "New",
        owner_id: a.id,
        recurrence: "RRULE:FREQ=DAILY",
      });
      expect(await rawRow(seriesId)).toMatchObject({
        title: "Renamed",
        recurrence: "RRULE:FREQ=DAILY;COUNT=3",
        notes: null,
        start_at: "2026-12-08T15:00:00+00:00",
      });
      expect(await rawRow(ids.get(9)!)).toBeNull();
      expect(await rawRow(ids.get(10)!)).not.toBeNull();
    });

    it("a list with one failing write changes nothing", async () => {
      const a = await newUser("a");
      const { r, seriesId, ids } = await seriesWith(a, [9]);
      const before = await rawRow(seriesId);
      const fresh = r.newId();
      await expect(
        r.applySeriesWrites(owner(a), [
          { op: "insert", row: oneOff(fresh) },
          { op: "update", id: seriesId, fields: { title: "Changed" } },
          { op: "delete", id: ids.get(9)! },
          { op: "update", id: r.newId(), fields: { title: "x" } },
        ]),
      ).rejects.toMatchObject({ code: "not_found" });
      expect(await rawRow(fresh)).toBeNull();
      expect(await rawRow(seriesId)).toEqual(before);
      expect(await rawRow(ids.get(9)!)).not.toBeNull();
    });

    it("B's list can't update or delete A's rows, and an owner_id in a row is ignored", async () => {
      const [a, b] = [await newUser("a"), await newUser("b")];
      const { seriesId } = await seriesWith(a, []);
      const before = await rawRow(seriesId);
      const rb = repo(b);
      for (const write of [
        { op: "update", id: seriesId, fields: { title: "Hijacked" } },
        { op: "delete", id: seriesId },
      ] as const) {
        await expect(rb.applySeriesWrites(owner(b), [write])).rejects.toMatchObject({
          code: "not_found",
        });
      }
      expect(await rawRow(seriesId)).toEqual(before);

      const mine = randomUUID();
      const res = await b.client.rpc("apply_series_edit", {
        p_writes: [
          {
            op: "insert",
            row: {
              ...eventJson(mine),
              owner_id: a.id,
              busy: true,
              cancelled: false,
              area_set_by_user: false,
            },
          },
        ],
      } as never);
      expect(res.error).toBeNull();
      expect((await rawRow(mine))!.owner_id).toBe(b.id);
    });

    it("re-keying exceptions onto each other's slots saves", async () => {
      const a = await newUser("a");
      const { r, seriesId, ids } = await seriesWith(a, [9, 10, 12, 13]);
      const rekey = (slot: number, to: number) => ({
        op: "update" as const,
        id: ids.get(slot)!,
        fields: { originalStart: at(to), timing: timing(to) },
      });
      await r.applySeriesWrites(owner(a), [
        // (a) daily +1 day: Dec 9 -> 10 while Dec 10 -> 11
        rekey(9, 10),
        rekey(10, 11),
        // (b) into a slot whose current row is deleted later in the same list
        rekey(12, 13),
        { op: "delete", id: ids.get(13)! },
      ]);
      const slots = (await r.seriesExceptions(owner(a), seriesId))
        .map((e) => e.originalStart)
        .sort();
      expect(slots).toEqual([at(10), at(11), at(13)]);
      expect((await rawRow(ids.get(9)!))!.original_start_at).toBe("2026-12-10T15:00:00+00:00");

      // A genuine collision at the end still fails and changes nothing.
      await expect(r.applySeriesWrites(owner(a), [rekey(9, 11)])).rejects.toMatchObject({
        code: "conflict",
      });
    });

    it("undo of a deleted imported series restores rows, ids, createdAt and the imports link, and import_events neither duplicates nor replaces them", async () => {
      const a = await newUser("a");
      const r = repo(a);
      const id = randomUUID();
      const res = await a.client.rpc(
        "import_events",
        importArgs(
          a.id,
          [{ ...eventJson(id, "Gym"), recurrence: "RRULE:FREQ=DAILY" }],
          [importJson(id, "google", "g-series")],
        ),
      );
      expect(res.error).toBeNull();
      const importId = (await r.importIdsOf(owner(a), [id as EventId])).get(id as EventId)![0]!;
      const exId = r.newId();
      await r.insert(owner(a), exceptionOf(exId, id as EventId, 9));
      const series = (await r.get(id as EventId))!;
      const exception = (await r.get(exId))!;
      const createdAt = series.createdAt;
      const importIds = [importId];

      await r.applySeriesWrites(owner(a), [
        { op: "delete", id: exId },
        { op: "delete", id: series.id },
      ]);
      expect(await rawRow(id)).toBeNull();
      expect((await importRowOf(importId)).event_id).toBeNull();

      const strip = ({ createdAt: c, updatedAt: _u, ...rest }: typeof series) => ({
        ...rest,
        createdAt: c,
      });
      await r.applySeriesWrites(owner(a), [
        { op: "insert", row: strip(series), importIds },
        { op: "insert", row: strip(exception) },
      ]);
      const back = (await rawRow(id))!;
      // Compared as instants: PostgREST drops trailing zeros (".46", not ".460").
      expect(Date.parse(back.created_at)).toBe(Date.parse(createdAt));
      expect(back.updated_at > back.created_at).toBe(true);
      expect((await rawRow(exId))!.updated_at > (await rawRow(exId))!.created_at).toBe(true);
      expect((await importRowOf(importId)).event_id).toBe(id);

      // The same sync again: the imports key is seen, so nothing is duplicated or replaced.
      const twin = randomUUID();
      const again = await a.client.rpc(
        "import_events",
        importArgs(
          a.id,
          [{ ...eventJson(twin, "Gym"), recurrence: "RRULE:FREQ=DAILY" }],
          [importJson(twin, "google", "g-series")],
          [id],
        ),
      );
      expect(again.error).toBeNull();
      const rows = await admin.from("events").select("id").eq("owner_id", a.id);
      expect(rows.data!.map((x) => x.id).sort()).toEqual([id, exId].sort());
    });

    it("inserted and updated rows count as edited", async () => {
      const a = await newUser("a");
      const { r, seriesId } = await seriesWith(a, []);
      const fresh = r.newId();
      await r.applySeriesWrites(owner(a), [
        { op: "insert", row: oneOff(fresh) },
        { op: "update", id: seriesId, fields: { notes: "n" } },
      ]);
      for (const id of [fresh, seriesId]) {
        const row = (await rawRow(id))!;
        expect(row.updated_at > row.created_at).toBe(true);
      }
    });
  });
});

describe("repeat changes through the use cases", () => {
  const weeklyTu = {
    freq: "weekly",
    interval: 1,
    days: ["TU"],
    weekStart: "MO",
    end: { kind: "never" },
  } as const;
  async function setUp(label: string) {
    const user = await newUser(label);
    const profiles = new SupabaseProfileRepository(user.client);
    await profiles.update(owner(user), { timeZone: TimeZoneIdSchema.parse("America/New_York") });
    const deps = {
      events: repo(user),
      profiles,
      areas: new SupabaseLifeAreaRepository(user.client),
      ...guessingDeps(user.client),
    };
    return { user, deps, actor: { kind: "user", userId: owner(user) } as const };
  }
  // Tuesdays 10:00 New York from Dec 8.
  const tuesdays = {
    title: "Seminar",
    timing: { kind: "timed", start: "2026-12-08T15:00:00Z", end: "2026-12-08T16:00:00Z" },
    lifeAreaId: null,
    location: null,
    meetingLink: null,
    notes: null,
    busy: true,
    rule: weeklyTu,
  };
  const occurrenceOf = (seriesId: EventId, day: number | string) => ({
    kind: "occurrence",
    seriesId,
    originalStart: `2026-12-${day}T15:00:00Z`,
  });

  it("create weekly, stop at the third occurrence, then Undo", async () => {
    const { user, deps, actor } = await setUp("a");
    const { id } = await createEvent(actor, tuesdays, deps);
    expect((await deps.events.get(id))!.rule).toEqual(weeklyTu);
    // The fourth date (Dec 29) is an exception the stop removes.
    await updateEvent(actor, { target: occurrenceOf(id, 29), patch: { title: "Party" } }, deps);
    // The series and its exceptions as the app reads them (createdAt to the millisecond).
    const state = async () => {
      const rows = [
        await deps.events.get(id),
        ...(await deps.events.seriesExceptions(owner(user), id)),
      ];
      return rows.map((r) => ({ ...r!, updatedAt: undefined }));
    };
    const before = await state();

    const { undo } = await updateEvent(
      actor,
      { target: occurrenceOf(id, 22), patch: { rule: null } },
      deps,
    );
    // Dec 21 ends at 05:00Z on Dec 22 in New York.
    expect((await deps.events.get(id))!.rule).toEqual({
      ...weeklyTu,
      end: { kind: "until", until: "2026-12-22T04:59:59Z" },
    });
    expect(await deps.events.seriesExceptions(owner(user), id)).toEqual([]);
    const rows = await admin
      .from("events")
      .select("id, title, recurrence, start_at")
      .eq("owner_id", user.id);
    expect(rows.data).toHaveLength(2);
    expect(rows.data!.find((r) => r.id !== id)).toMatchObject({
      title: "Seminar",
      recurrence: null,
      start_at: "2026-12-22T15:00:00+00:00",
    });

    await undoEdit(actor, undo, deps);
    expect(await state()).toEqual(before);
    const left = await admin.from("events").select("id").eq("owner_id", user.id);
    expect(left.data).toHaveLength(2);
  });

  it("stopping at the first occurrence: the exceptions go before the series loses its rule", async () => {
    const { user, deps, actor } = await setUp("a");
    const { id } = await createEvent(actor, tuesdays, deps);
    await updateEvent(actor, { target: occurrenceOf(id, 15), patch: { title: "Party" } }, deps);
    const { undo } = await updateEvent(
      actor,
      { target: occurrenceOf(id, "08"), patch: { title: "Once", rule: null } },
      deps,
    );
    const rows = await admin.from("events").select("id, title, recurrence").eq("owner_id", user.id);
    expect(rows.data).toEqual([{ id, title: "Once", recurrence: null }]);

    await undoEdit(actor, undo, deps);
    expect((await deps.events.get(id))!.rule).toEqual(weeklyTu);
    expect(await deps.events.seriesExceptions(owner(user), id)).toMatchObject([{ title: "Party" }]);
  });

  it("a one-off made repeating, then Undo", async () => {
    const { deps, actor } = await setUp("a");
    const { id } = await createEvent(actor, { ...tuesdays, rule: undefined }, deps);
    const { undo } = await updateEvent(
      actor,
      { target: { kind: "event", id }, patch: { rule: { ...weeklyTu, days: ["MO", "WE"] } } },
      deps,
    );
    // Mon/Wed doesn't produce Tuesday Dec 8: the event moves to Wednesday Dec 9.
    expect(await deps.events.get(id)).toMatchObject({
      rule: { days: ["MO", "WE"] },
      timing: { start: "2026-12-09T15:00:00Z" },
    });

    await undoEdit(actor, undo, deps);
    expect(await deps.events.get(id)).toMatchObject({
      rule: null,
      timing: { start: "2026-12-08T15:00:00Z" },
    });
  });

  it("an event keeps three extras through update, a series 'all events' edit, and Undo of both", async () => {
    const { user, deps, actor } = await setUp("a");
    const main = await newArea(user, "Main");
    const three = [await newArea(user, "X1"), await newArea(user, "X2"), await newArea(user, "X3")];
    const extrasOf = async (id: EventId) =>
      [...(await deps.events.get(id))!.alsoLifeAreaIds].sort();
    const sorted = [...three].sort();
    const areas = { lifeAreaId: main, alsoLifeAreaIds: three };

    // A one-off: created with three, narrowed to one, then Undo brings back all three.
    const { id: one } = await createEvent(actor, { ...tuesdays, rule: undefined, ...areas }, deps);
    expect(await extrasOf(one)).toEqual(sorted);
    const narrowed = await updateEvent(
      actor,
      {
        target: { kind: "event", id: one },
        patch: { lifeAreaId: main, alsoLifeAreaIds: [three[0]!] },
      },
      deps,
    );
    expect(await extrasOf(one)).toEqual([three[0]]);
    await undoEdit(actor, narrowed.undo, deps);
    expect(await extrasOf(one)).toEqual(sorted);

    // A series: "This and following" copies the three to the new series row.
    const { id } = await createEvent(actor, { ...tuesdays, ...areas }, deps);
    const following = await updateEvent(
      actor,
      { target: occurrenceOf(id, 22), scope: "following", patch: { title: "Later" } },
      deps,
    );
    const later = (await deps.events.listAll(owner(user))).find((e) => e.title === "Later")!;
    expect(await extrasOf(later.id)).toEqual(sorted);
    await undoEdit(actor, following.undo, deps);

    // "All events" clears them; Undo brings back all three.
    const all = await updateEvent(
      actor,
      {
        target: occurrenceOf(id, 15),
        scope: "all",
        patch: { lifeAreaId: main, alsoLifeAreaIds: [] },
      },
      deps,
    );
    expect(await extrasOf(id)).toEqual([]);
    await undoEdit(actor, all.undo, deps);
    expect(await extrasOf(id)).toEqual(sorted);
  });

  it("Undo of deleting a task's block keeps events.task_id", async () => {
    const { user, deps, actor } = await setUp("a");
    const task = await user.client
      .from("tasks")
      .insert({ owner_id: user.id, title: "Write", source: "orbit" })
      .select("id")
      .single();
    expect(task.error).toBeNull();
    const taskId = task.data!.id as TaskId;
    const id = await insertOneOff(user, { taskId });
    const { undo } = await deleteEvent(actor, { target: { kind: "event", id } }, deps);
    expect((await rawRow(id))?.task_id ?? null).toBeNull();
    await undoEdit(actor, undo, deps);
    expect((await rawRow(id))?.task_id).toBe(taskId);
  });

  it("a second user can't stop another user's series", async () => {
    const a = await setUp("a");
    const b = await setUp("b");
    const { id } = await createEvent(a.actor, tuesdays, a.deps);
    const error = await updateEvent(
      b.actor,
      { target: occurrenceOf(id, 22), patch: { rule: null } },
      b.deps,
    ).catch((e: unknown) => e);
    expect((error as DomainError).code).toBe("not_found");
    expect((await a.deps.events.get(id))!.rule).toEqual(weeklyTu);
  });
});
