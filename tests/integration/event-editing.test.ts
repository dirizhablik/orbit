import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import type { RestorableEvent } from "@/modules/events/domain";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import type { EventId, Instant, LifeAreaId, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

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
    areaSetByUser: false,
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
  const { lifeAreaId, areaSetByUser, createdAt } = row;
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
    areaSetByUser,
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

  it("an update of the area only, set by the user, counts as an edit", async () => {
    const a = await newUser("a");
    const area = await newArea(a);
    const id = await insertOneOff(a);
    await repo(a).update(owner(a), id, { lifeAreaId: area, areaSetByUser: true });
    const row = (await rawRow(id))!;
    expect([row.life_area_id, row.area_set_by_user]).toEqual([area, true]);
    expect(row.updated_at > row.created_at).toBe(true);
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
});
