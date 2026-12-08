import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createSecretBox } from "@/infrastructure/crypto/secret-box";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseSecretStore } from "@/infrastructure/db/connection-secrets-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import type { CalendarSourceInput } from "@/modules/integrations/application/ports";
import type {
  CalendarSource,
  Provider,
  SyncedEventDraft,
  SyncedTaskDraft,
} from "@/modules/integrations/domain";
import {
  InstantSchema,
  LocalDateSchema,
  TimeZoneIdSchema,
  type UserId,
} from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const at = (value: string) => InstantSchema.parse(value);
const day = (value: string) => LocalDateSchema.parse(value);
const NY = TimeZoneIdSchema.parse("America/New_York");
const NOW = at("2026-12-05T12:00:00.000Z");

const created: string[] = [];
afterEach(async () => {
  const admin = adminClient();
  await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
});

function sourceInput(externalId: string, extra: Partial<CalendarSourceInput> = {}) {
  return {
    externalId,
    name: externalId,
    color: null,
    timeZone: NY,
    included: true,
    defaultLifeAreaId: null,
    ...extra,
  };
}

/** A signed-in user with one connection and its sources, through the repositories. */
async function setup(provider: Provider = "google", sourceIds = ["cal-1"]) {
  const user = await createTestUser("integrations");
  created.push(user.id);
  const ownerId = user.id as UserId;
  const connections = new SupabaseConnectionRepository(user.client);
  const sources = new SupabaseCalendarSourceRepository(user.client);
  const items = new SupabaseSyncedItemRepository(user.client);
  const connection = await connections.upsert(ownerId, provider, "sam@example.com", NOW);
  await sources.upsertMany(
    ownerId,
    connection.id,
    sourceIds.map((id) => sourceInput(id)),
  );
  const list = await sources.list(ownerId, connection.id);
  const byExternalId = (id: string) => list.find((s) => s.externalId === id) as CalendarSource;
  return { user, ownerId, connections, sources, items, connection, source: byExternalId };
}

function timed(externalId: string, start: string, end: string): SyncedEventDraft {
  return {
    externalId,
    icalUid: `${externalId}@ical`,
    etag: '"1"',
    timing: { kind: "timed", start: at(start), end: at(end), timeZone: NY },
    title: `Event ${externalId}`,
    notes: null,
    location: null,
    busy: true,
    cancelled: false,
  };
}

function allDay(externalId: string, startDate: string, endDate: string): SyncedEventDraft {
  return {
    ...timed(externalId, "2026-01-01T00:00:00.000Z", "2026-01-01T01:00:00.000Z"),
    timing: { kind: "all_day", startDate: day(startDate), endDate: day(endDate) },
  };
}

function task(externalId: string, due: SyncedTaskDraft["due"] = null): SyncedTaskDraft {
  return { externalId, title: `Task ${externalId}`, due };
}
const dueAt = (value: string) => ({ kind: "instant" as const, at: at(value) });
const dueOn = (value: string) => ({ kind: "date" as const, date: day(value), timeZone: NY });

async function externalIds(ctx: Awaited<ReturnType<typeof setup>>, table: "events" | "tasks") {
  const { data, error } = await ctx.user.client.from(table).select("external_id");
  expect(error).toBeNull();
  return data!.map((row) => row.external_id).sort();
}

describe("integration repositories", () => {
  beforeAll(() => {
    // Point the app's server env (used by the admin client) at local Supabase.
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it("upserting the same drafts twice keeps one row each", async () => {
    const ctx = await setup();
    const source = ctx.source("cal-1");
    const events = [
      timed("e1", "2026-12-07T15:00:00.000Z", "2026-12-07T16:00:00.000Z"),
      allDay("e2", "2026-12-08", "2026-12-09"),
    ];
    expect(await ctx.items.upsertEvents(ctx.ownerId, source, events, NOW)).toBe(2);
    expect(await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1")], NOW)).toBe(1);

    // The second pass updates in place, including a switch of timing shape.
    const moved = { ...allDay("e1", "2026-12-07", "2026-12-08"), title: "Renamed" };
    expect(await ctx.items.upsertEvents(ctx.ownerId, source, [moved, events[1]!], NOW)).toBe(2);
    await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1")], NOW);

    expect(await externalIds(ctx, "events")).toEqual(["e1", "e2"]);
    expect(await externalIds(ctx, "tasks")).toEqual(["t1"]);
    const { events: stored } = await ctx.items.listRange(ctx.ownerId, {
      start: at("2026-12-07T00:00:00.000Z"),
      end: at("2026-12-10T00:00:00.000Z"),
    });
    expect(stored.find((e) => e.externalId === "e1")).toMatchObject({
      title: "Renamed",
      source: "google",
      timing: { kind: "all_day", startDate: "2026-12-07", endDate: "2026-12-08" },
    });
  });

  it("two concurrent upserts of the same drafts end with one row each", async () => {
    const ctx = await setup();
    const source = ctx.source("cal-1");
    const events = [timed("e1", "2026-12-07T15:00:00.000Z", "2026-12-07T16:00:00.000Z")];
    const tasks = [task("t1", dueAt("2026-12-09T05:00:00.000Z"))];
    await Promise.all([
      ctx.items.upsertEvents(ctx.ownerId, source, events, NOW),
      ctx.items.upsertEvents(ctx.ownerId, source, events, NOW),
      ctx.items.upsertTasks(ctx.ownerId, source, tasks, NOW),
      ctx.items.upsertTasks(ctx.ownerId, source, tasks, NOW),
    ]);
    expect(await externalIds(ctx, "events")).toEqual(["e1"]);
    expect(await externalIds(ctx, "tasks")).toEqual(["t1"]);
  });

  it("the same external id on two calendars stores two rows", async () => {
    const ctx = await setup("google", ["cal-1", "cal-2"]);
    const [one, two] = [ctx.source("cal-1"), ctx.source("cal-2")];
    const draft = timed("shared", "2026-12-07T15:00:00.000Z", "2026-12-07T16:00:00.000Z");
    await ctx.items.upsertEvents(ctx.ownerId, one, [draft], NOW);
    await ctx.items.upsertEvents(ctx.ownerId, two, [draft], NOW);
    expect(await externalIds(ctx, "events")).toEqual(["shared", "shared"]);

    // Cancelling and deleting by source touch only that calendar's row.
    expect(await ctx.items.cancelEvents(ctx.ownerId, one.id, ["shared", "absent"], NOW)).toBe(1);
    const { data } = await ctx.user.client.from("events").select("calendar_source_id, cancelled");
    expect(data).toEqual(
      expect.arrayContaining([
        { calendar_source_id: one.id, cancelled: true },
        { calendar_source_id: two.id, cancelled: false },
      ]),
    );
    await ctx.items.deleteBySource(ctx.ownerId, one.id);
    const rest = await ctx.user.client.from("events").select("calendar_source_id");
    expect(rest.data).toEqual([{ calendar_source_id: two.id }]);
  });

  it("a sync upsert never changes a task's status", async () => {
    const ctx = await setup("canvas", ["feed"]);
    const source = ctx.source("feed");
    await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1")], NOW);
    const done = await ctx.user.client
      .from("tasks")
      .update({ status: "done", completed_at: NOW })
      .eq("external_id", "t1");
    expect(done.error).toBeNull();

    const renamed = { ...task("t1", dueOn("2026-12-11")), title: "Essay draft" };
    await ctx.items.upsertTasks(ctx.ownerId, source, [renamed], NOW);

    const { data } = await ctx.user.client
      .from("tasks")
      .select("title, status, completed_at, source, due_date, due_time_zone")
      .single();
    expect(data).toMatchObject({
      title: "Essay draft",
      status: "done",
      source: "canvas",
      due_date: "2026-12-11",
      due_time_zone: NY,
    });
    expect(data!.completed_at).not.toBeNull();
  });

  it("deleteUpcomingMissing keeps past items", async () => {
    const ctx = await setup("canvas", ["feed", "other"]);
    const [feed, other] = [ctx.source("feed"), ctx.source("other")];
    await ctx.items.upsertEvents(
      ctx.ownerId,
      feed,
      [
        timed("past", "2026-12-04T15:00:00.000Z", "2026-12-04T16:00:00.000Z"),
        timed("started", "2026-12-05T11:00:00.000Z", "2026-12-05T13:00:00.000Z"),
        timed("gone", "2026-12-06T15:00:00.000Z", "2026-12-06T16:00:00.000Z"),
        timed("kept", "2026-12-07T15:00:00.000Z", "2026-12-07T16:00:00.000Z"),
        allDay("past-day", "2026-12-03", "2026-12-04"),
        allDay("today", "2026-12-05", "2026-12-06"),
      ],
      NOW,
    );
    await ctx.items.upsertEvents(
      ctx.ownerId,
      other,
      [timed("elsewhere", "2026-12-06T15:00:00.000Z", "2026-12-06T16:00:00.000Z")],
      NOW,
    );
    await ctx.items.upsertTasks(
      ctx.ownerId,
      feed,
      [
        task("t-past", dueAt("2026-12-01T05:00:00.000Z")),
        task("t-gone", dueOn("2026-12-12")),
        task("t-kept", dueAt("2026-12-12T05:00:00.000Z")),
        task("t-undated"),
      ],
      NOW,
    );

    const removed = await ctx.items.deleteUpcomingMissing(
      ctx.ownerId,
      feed.id,
      ["kept", "t-kept"],
      NOW,
    );

    // An all-day item dated today (UTC) still counts as upcoming, as in the fake.
    expect(removed).toBe(3);
    expect(await externalIds(ctx, "events")).toEqual([
      "elsewhere",
      "kept",
      "past",
      "past-day",
      "started",
    ]);
    expect(await externalIds(ctx, "tasks")).toEqual(["t-kept", "t-past", "t-undated"]);
  });

  it("deleteEventsMissingInRange deletes only unkept events inside the range", async () => {
    const ctx = await setup("google", ["cal-1", "cal-2"]);
    const [one, two] = [ctx.source("cal-1"), ctx.source("cal-2")];
    const range = { start: at("2026-11-01T10:00:00.000Z"), end: at("2026-11-08T00:00:00.000Z") };
    await ctx.items.upsertEvents(
      ctx.ownerId,
      one,
      [
        timed("inside", "2026-11-03T15:00:00.000Z", "2026-11-03T16:00:00.000Z"),
        timed("kept", "2026-11-03T17:00:00.000Z", "2026-11-03T18:00:00.000Z"),
        timed("straddles", "2026-11-01T09:00:00.000Z", "2026-11-01T10:30:00.000Z"),
        timed("ends-at-start", "2026-11-01T09:00:00.000Z", "2026-11-01T10:00:00.000Z"),
        timed("after", "2026-11-08T00:00:00.000Z", "2026-11-08T01:00:00.000Z"),
        allDay("first-day", "2026-11-01", "2026-11-02"), // the range starts mid-day
        allDay("mid-day", "2026-11-03", "2026-11-04"),
        allDay("last-day", "2026-11-07", "2026-11-08"),
        allDay("next-day", "2026-11-08", "2026-11-09"),
      ],
      NOW,
    );
    await ctx.items.upsertEvents(
      ctx.ownerId,
      two,
      [timed("inside", "2026-11-03T15:00:00.000Z", "2026-11-03T16:00:00.000Z")],
      NOW,
    );
    await ctx.items.upsertTasks(ctx.ownerId, one, [task("t1", dueOn("2026-11-03"))], NOW);

    const removed = await ctx.items.deleteEventsMissingInRange(
      ctx.ownerId,
      one.id,
      ["kept"],
      range,
    );

    expect(removed).toBe(4);
    const { data } = await ctx.user.client
      .from("events")
      .select("external_id")
      .eq("calendar_source_id", one.id);
    expect(data!.map((row) => row.external_id).sort()).toEqual([
      "after",
      "ends-at-start",
      "first-day",
      "kept",
      "next-day",
    ]);
    expect(await externalIds(ctx, "tasks")).toEqual(["t1"]);
    expect((await ctx.items.listRange(ctx.ownerId, range)).events).toContainEqual(
      expect.objectContaining({ calendarSourceId: two.id, externalId: "inside" }),
    );
  });

  it("tryStartSync grants one of two concurrent callers", async () => {
    const ctx = await setup();
    const { ownerId, connection, connections } = ctx;
    const results = await Promise.all([
      connections.tryStartSync(ownerId, connection.id, NOW, 300),
      connections.tryStartSync(ownerId, connection.id, NOW, 300),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);

    // The lease expires, and finishing a sync releases it.
    expect(
      await connections.tryStartSync(ownerId, connection.id, at("2026-12-05T12:04:59.000Z"), 300),
    ).toBe(false);
    expect(
      await connections.tryStartSync(ownerId, connection.id, at("2026-12-05T12:05:01.000Z"), 300),
    ).toBe(true);
    await connections.finishSync(ownerId, connection.id, { ok: true, at: NOW });
    expect(await connections.tryStartSync(ownerId, connection.id, NOW, 300)).toBe(true);
  });

  it("a connection upsert reactivates and finishSync records outcomes", async () => {
    const ctx = await setup();
    const { ownerId, connection, connections } = ctx;
    expect(connection).toMatchObject({ provider: "google", status: "active", lastSyncedAt: null });

    await connections.finishSync(ownerId, connection.id, { ok: true, at: NOW });
    expect(await connections.get(ownerId, "google")).toMatchObject({
      lastSyncedAt: NOW,
      lastErrorCode: null,
      syncStartedAt: null,
    });

    await connections.tryStartSync(ownerId, connection.id, NOW, 300);
    await connections.finishSync(ownerId, connection.id, {
      ok: false,
      code: "google_reauth",
      status: "needs_reauth",
    });
    expect(await connections.get(ownerId, "google")).toMatchObject({
      status: "needs_reauth",
      lastErrorCode: "google_reauth",
      lastSyncedAt: NOW,
      syncStartedAt: null,
    });

    const again = await connections.upsert(ownerId, "google", "new@example.com", NOW);
    expect(again).toMatchObject({
      id: connection.id,
      status: "active",
      lastErrorCode: null,
      accountLabel: "new@example.com",
      lastSyncedAt: NOW,
    });
    expect(await connections.list(ownerId)).toEqual([again]);
    expect(await connections.get(ownerId, "canvas")).toBeNull();
  });

  it("upsertMany overwrites the given fields and update patches cursors", async () => {
    const ctx = await setup();
    const { ownerId, connection, sources } = ctx;
    expect(ctx.source("cal-1")).toMatchObject({ timeZone: NY, included: true, syncToken: null });

    await sources.upsertMany(ownerId, connection.id, [
      sourceInput("cal-1", { name: "Work", included: false, timeZone: null, color: "#112233" }),
    ]);
    await sources.upsertMany(ownerId, connection.id, []);
    const [source] = await sources.list(ownerId);
    expect(source).toMatchObject({
      name: "Work",
      included: false,
      timeZone: null,
      color: "#112233",
    });

    expect(source!.windowPulledAt).toBeNull();
    await sources.update(ownerId, source!.id, {
      syncToken: "tok",
      lastSyncedAt: NOW,
      windowPulledAt: NOW,
    });
    await sources.update(ownerId, source!.id, { syncToken: null, etag: '"e"' });
    expect((await sources.list(ownerId, connection.id))[0]).toMatchObject({
      syncToken: null,
      etag: '"e"',
      lastSyncedAt: NOW,
      windowPulledAt: NOW,
      included: false,
    });
  });

  it("the secret store round-trips and the row holds no plaintext", async () => {
    const ctx = await setup("canvas", ["feed"]);
    const store = new SupabaseSecretStore(createSecretBox(randomBytes(32).toString("base64")));
    const plaintext = "https://canvas.example.edu/feeds/calendars/user_abc123.ics";

    await store.put(ctx.ownerId, ctx.connection.id, "first");
    await store.put(ctx.ownerId, ctx.connection.id, plaintext);
    expect(await store.get(ctx.ownerId, ctx.connection.id)).toBe(plaintext);

    const { data } = await adminClient()
      .from("connection_secrets")
      .select("*")
      .eq("connection_id", ctx.connection.id);
    expect(data).toHaveLength(1);
    const raw = JSON.stringify(data);
    expect(raw).not.toContain(plaintext);
    expect(raw).not.toContain(Buffer.from(plaintext).toString("hex"));

    // Another owner's id never reads it.
    const other = await createTestUser("integrations-other");
    created.push(other.id);
    expect(await store.get(other.id as UserId, ctx.connection.id)).toBeNull();
  });

  it("under the service role, another owner's id never reaches B's rows", async () => {
    const [a, b] = [await setup("canvas", ["feed"]), await setup("canvas", ["feed"])];
    const [aSource, bSource] = [a.source("feed"), b.source("feed")];
    for (const ctx of [a, b]) {
      const source = ctx.source("feed");
      await ctx.items.upsertEvents(
        ctx.ownerId,
        source,
        [
          timed("upcoming", "2026-12-07T15:00:00.000Z", "2026-12-07T16:00:00.000Z"),
          allDay("day", "2026-12-08", "2026-12-09"),
        ],
        NOW,
      );
      await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1", dueOn("2026-12-12"))], NOW);
    }
    // The cron route runs these adapters on the admin client, where RLS hides nothing.
    const admin = adminClient();
    const items = new SupabaseSyncedItemRepository(admin);
    const sources = new SupabaseCalendarSourceRepository(admin);
    const connections = new SupabaseConnectionRepository(admin);
    const range = { start: at("2026-12-01T00:00:00.000Z"), end: at("2026-12-31T00:00:00.000Z") };
    const bRows = async () => {
      const [events, tasks, source, connection] = await Promise.all([
        admin.from("events").select("*").eq("owner_id", b.ownerId).order("external_id"),
        admin.from("tasks").select("*").eq("owner_id", b.ownerId),
        admin.from("calendar_sources").select("*").eq("owner_id", b.ownerId),
        admin.from("connections").select("*").eq("owner_id", b.ownerId),
      ]);
      return [events.data, tasks.data, source.data, connection.data];
    };
    const before = await bRows();
    expect(before[0]).toHaveLength(2);

    expect(await items.deleteUpcomingMissing(a.ownerId, bSource.id, [], NOW)).toBe(0);
    expect(await items.deleteEventsMissingInRange(a.ownerId, bSource.id, [], range)).toBe(0);
    expect(await items.cancelEvents(a.ownerId, bSource.id, ["upcoming", "day"], NOW)).toBe(0);
    await items.deleteBySource(a.ownerId, bSource.id);
    // The id-chunk delete is private; it is reached directly with B's primary keys.
    const bEventIds = (before[0] as Array<{ id: string }>).map((row) => row.id);
    const chunkDelete = items as unknown as {
      deleteIds(table: "events", ownerId: UserId, ids: string[]): Promise<number>;
    };
    expect(await chunkDelete.deleteIds("events", a.ownerId, bEventIds)).toBe(0);
    await sources.update(a.ownerId, bSource.id, { included: false, syncToken: "stolen" });
    expect(await connections.tryStartSync(a.ownerId, b.connection.id, NOW, 300)).toBe(false);
    await connections.finishSync(a.ownerId, b.connection.id, {
      ok: false,
      code: "x",
      status: "error",
    });
    await connections.delete(a.ownerId, b.connection.id);
    expect(await items.listRange(a.ownerId, range)).toMatchObject({
      events: expect.not.arrayContaining([
        expect.objectContaining({ calendarSourceId: bSource.id }),
      ]),
    });
    expect(await sources.list(a.ownerId)).toEqual([aSource]);

    expect(await bRows()).toEqual(before);
    // Control: the same calls with A's own ids do change A's rows on this client.
    expect(await items.deleteUpcomingMissing(a.ownerId, aSource.id, [], NOW)).toBe(3);
  });

  it("the secret store rejects another owner's connection and leaves its secret alone", async () => {
    const [a, b] = [await setup("canvas", ["feed"]), await setup("canvas", ["feed"])];
    const store = new SupabaseSecretStore(createSecretBox(randomBytes(32).toString("base64")));
    await store.put(b.ownerId, b.connection.id, "b-secret");
    const row = () =>
      adminClient().from("connection_secrets").select("*").eq("connection_id", b.connection.id);
    const before = (await row()).data;

    await expect(store.put(a.ownerId, b.connection.id, "a-overwrite")).rejects.toThrow(
      "connection_secrets upsert failed: 23503",
    );

    expect((await row()).data).toEqual(before);
    expect(await store.get(b.ownerId, b.connection.id)).toBe("b-secret");
    expect(await store.get(a.ownerId, b.connection.id)).toBeNull();
  });

  it("listAll returns all the owner's synced items, whatever their dates, and no one else's", async () => {
    const [a, b] = [await setup("canvas", ["feed"]), await setup("canvas", ["feed"])];
    for (const ctx of [a, b]) {
      const source = ctx.source("feed");
      await ctx.items.upsertEvents(
        ctx.ownerId,
        source,
        [
          timed("long-ago", "2019-03-10T15:00:00.000Z", "2019-03-10T16:00:00.000Z"),
          allDay("far-ahead", "2031-12-31", "2032-01-01"),
        ],
        NOW,
      );
      await ctx.items.upsertTasks(ctx.ownerId, source, [task("undated")], NOW);
    }
    // Under the service role (no RLS) the owner filter alone keeps B's rows out.
    for (const items of [a.items, new SupabaseSyncedItemRepository(adminClient())]) {
      const { events, tasks } = await items.listAll(a.ownerId);
      expect(events.map((e) => e.externalId).sort()).toEqual(["far-ahead", "long-ago"]);
      expect(events.every((e) => e.calendarSourceId === a.source("feed").id)).toBe(true);
      expect(tasks.map((t) => [t.externalId, t.calendarSourceId])).toEqual([
        ["undated", a.source("feed").id],
      ]);
    }
  });

  it("listRange returns timed and all-day items overlapping the range", async () => {
    const ctx = await setup("canvas", ["feed"]);
    const source = ctx.source("feed");
    // Nov 1 in New York is the 25-hour fall-back day.
    const range = { start: at("2026-11-01T04:00:00.000Z"), end: at("2026-11-02T05:00:00.000Z") };
    const lecture = timed("lecture", "2026-11-01T14:00:00.000Z", "2026-11-01T15:30:00.000Z");
    await ctx.items.upsertEvents(
      ctx.ownerId,
      source,
      [
        lecture,
        timed("before", "2026-10-31T12:00:00.000Z", "2026-10-31T13:00:00.000Z"),
        timed("straddles", "2026-11-01T03:00:00.000Z", "2026-11-01T04:30:00.000Z"),
        timed("ends-at-start", "2026-11-01T03:00:00.000Z", "2026-11-01T04:00:00.000Z"),
        timed("starts-at-end", "2026-11-02T05:00:00.000Z", "2026-11-02T06:00:00.000Z"),
        allDay("the-day", "2026-11-01", "2026-11-02"),
        allDay("day-before", "2026-10-31", "2026-11-01"), // widened; buildCalendar trims it
        allDay("week-before", "2026-10-25", "2026-10-26"),
      ],
      NOW,
    );
    await ctx.items.upsertTasks(
      ctx.ownerId,
      source,
      [
        task("due-inside", dueAt("2026-11-01T16:00:00.000Z")),
        task("due-at-end", dueAt("2026-11-02T05:00:00.000Z")),
        task("due-on-day", dueOn("2026-11-01")),
        task("due-later", dueOn("2026-11-10")),
        task("undated"),
      ],
      NOW,
    );

    const { events, tasks } = await ctx.items.listRange(ctx.ownerId, range);

    expect(events.map((e) => e.externalId).sort()).toEqual([
      "day-before",
      "lecture",
      "straddles",
      "the-day",
    ]);
    expect(tasks.map((t) => t.externalId).sort()).toEqual(["due-inside", "due-on-day"]);
    expect(events.find((e) => e.externalId === "lecture")).toEqual({
      ...lecture,
      id: expect.any(String),
      calendarSourceId: source.id,
      source: "canvas",
    });
    expect(tasks.find((t) => t.externalId === "due-on-day")).toEqual({
      ...task("due-on-day", dueOn("2026-11-01")),
      id: expect.any(String),
      calendarSourceId: source.id,
      status: "todo",
    });
  });
});
