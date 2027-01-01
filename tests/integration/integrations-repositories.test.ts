import { SupabaseAskChatRepository } from "@/infrastructure/db/ask-chat-repository";
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createSecretBox } from "@/infrastructure/crypto/secret-box";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseChecklistRepository } from "@/infrastructure/db/checklist-repository";
import { SupabaseHabitRepository } from "@/infrastructure/db/habit-repository";
import { SupabaseAreaExampleRepository } from "@/infrastructure/db/area-example-repository";
import { SupabaseHiddenSuggestionRepository } from "@/infrastructure/db/hidden-suggestion-repository";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseSecretStore } from "@/infrastructure/db/connection-secrets-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseImportRepository } from "@/infrastructure/db/import-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { exportAccountData } from "@/modules/profile/application/account-use-cases";
import { importCanvas, importGoogle } from "@/modules/integrations/application/import";
import { calendarDays } from "@/modules/integrations/application/views";
import type {
  CalendarSourceInput,
  GoogleCalendarClient,
} from "@/modules/integrations/application/ports";
import type { CalendarSource, Provider, SyncedTaskDraft } from "@/modules/integrations/domain";
import {
  InstantSchema,
  LocalDateSchema,
  TimeZoneIdSchema,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import { adminClient, createTestUser, guessingDeps } from "./helpers";

const at = (value: string) => InstantSchema.parse(value);
const day = (value: string) => LocalDateSchema.parse(value);
const NY = TimeZoneIdSchema.parse("America/New_York");
const NOW = at("2026-12-05T12:00:00Z");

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

function task(externalId: string, due: SyncedTaskDraft["due"] = null): SyncedTaskDraft {
  return { externalId, title: `Task ${externalId}`, due };
}
const dueAt = (value: string) => ({ kind: "instant" as const, at: at(value) });
const dueOn = (value: string) => ({ kind: "date" as const, date: day(value), timeZone: NY });

async function externalIds(ctx: Awaited<ReturnType<typeof setup>>) {
  const { data, error } = await ctx.user.client.from("tasks").select("external_id");
  expect(error).toBeNull();
  return data!.map((row) => row.external_id).sort();
}

describe("integration repositories", () => {
  beforeAll(() => {
    // Point the app's server env (used by the admin client) at local Supabase.
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it("upserting the same tasks twice keeps one row each", async () => {
    const ctx = await setup();
    const source = ctx.source("cal-1");
    expect(await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1")], NOW)).toBe(1);
    await ctx.items.upsertTasks(ctx.ownerId, source, [task("t1")], NOW);
    expect(await externalIds(ctx)).toEqual(["t1"]);
  });

  it("two concurrent upserts of the same tasks end with one row each", async () => {
    const ctx = await setup();
    const source = ctx.source("cal-1");
    const tasks = [task("t1", dueAt("2026-12-09T05:00:00.000Z"))];
    await Promise.all([
      ctx.items.upsertTasks(ctx.ownerId, source, tasks, NOW),
      ctx.items.upsertTasks(ctx.ownerId, source, tasks, NOW),
    ]);
    expect(await externalIds(ctx)).toEqual(["t1"]);
  });

  it("the same external id on two calendars stores two rows; deleteBySource takes one", async () => {
    const ctx = await setup("google", ["cal-1", "cal-2"]);
    const [one, two] = [ctx.source("cal-1"), ctx.source("cal-2")];
    await ctx.items.upsertTasks(ctx.ownerId, one, [task("shared")], NOW);
    await ctx.items.upsertTasks(ctx.ownerId, two, [task("shared")], NOW);
    expect(await externalIds(ctx)).toEqual(["shared", "shared"]);

    await ctx.items.deleteBySource(ctx.ownerId, one.id);
    const rest = await ctx.user.client.from("tasks").select("calendar_source_id");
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
    await ctx.items.upsertTasks(ctx.ownerId, other, [task("t-gone", dueOn("2026-12-12"))], NOW);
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

    expect(removed).toBe(1);
    // The other calendar's task of the same id is untouched.
    expect(await externalIds(ctx)).toEqual(["t-gone", "t-kept", "t-past", "t-undated"]);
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
      await ctx.items.upsertTasks(
        ctx.ownerId,
        ctx.source("feed"),
        [task("t1", dueOn("2026-12-12"))],
        NOW,
      );
    }
    // The cron route runs these adapters on the admin client, where RLS hides nothing.
    const admin = adminClient();
    const items = new SupabaseSyncedItemRepository(admin);
    const sources = new SupabaseCalendarSourceRepository(admin);
    const connections = new SupabaseConnectionRepository(admin);
    const range = { start: at("2026-12-01T00:00:00.000Z"), end: at("2026-12-31T00:00:00.000Z") };
    const bRows = async () => {
      const [tasks, source, connection] = await Promise.all([
        admin.from("tasks").select("*").eq("owner_id", b.ownerId),
        admin.from("calendar_sources").select("*").eq("owner_id", b.ownerId),
        admin.from("connections").select("*").eq("owner_id", b.ownerId),
      ]);
      return [tasks.data, source.data, connection.data];
    };
    const before = await bRows();
    expect(before[0]).toHaveLength(1);

    expect(await items.deleteUpcomingMissing(a.ownerId, bSource.id, [], NOW)).toBe(0);
    await items.deleteBySource(a.ownerId, bSource.id);
    // The id-chunk delete is private; it is reached directly with B's primary keys.
    const bTaskIds = (before[0] as Array<{ id: string }>).map((row) => row.id);
    const chunkDelete = items as unknown as {
      deleteIds(ownerId: UserId, ids: string[]): Promise<number>;
    };
    expect(await chunkDelete.deleteIds(a.ownerId, bTaskIds)).toBe(0);
    await sources.update(a.ownerId, bSource.id, { included: false, syncToken: "stolen" });
    expect(await connections.tryStartSync(a.ownerId, b.connection.id, NOW, 300)).toBe(false);
    await connections.finishSync(a.ownerId, b.connection.id, {
      ok: false,
      code: "x",
      status: "error",
    });
    await connections.delete(a.ownerId, b.connection.id);
    expect(await items.listRange(a.ownerId, range)).toMatchObject({
      tasks: expect.not.arrayContaining([
        expect.objectContaining({ calendarSourceId: bSource.id }),
      ]),
    });
    expect(await sources.list(a.ownerId)).toEqual([aSource]);

    expect(await bRows()).toEqual(before);
    // Control: the same calls with A's own ids do change A's rows on this client.
    expect(await items.deleteUpcomingMissing(a.ownerId, aSource.id, [], NOW)).toBe(1);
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

  it("export includes imports with calendar names and Orbit events with their rule", async () => {
    const ctx = await setup("google", ["cal-1"]);
    const source = ctx.source("cal-1");
    const events = new SupabaseEventRepository(ctx.user.client);
    const imports = new SupabaseImportRepository(ctx.user.client);
    const id = events.newId();
    await imports.commit(ctx.ownerId, {
      events: [
        {
          id,
          timing: {
            kind: "timed",
            start: at("2026-12-07T15:00:00Z"),
            end: at("2026-12-07T16:00:00Z"),
            timeZone: NY,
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
          rule: {
            freq: "weekly",
            interval: 1,
            days: ["MO"],
            weekStart: "MO",
            end: { kind: "never" },
          },
          recurringEventId: null,
          originalStart: null,
        },
      ],
      imports: [
        {
          provider: "google",
          calendarExternalId: "cal-1",
          externalId: "ev-1",
          icalUid: null,
          calendarSourceId: source.id,
          calendarName: "Personal",
          eventId: id,
        },
      ],
      replace: [],
    });

    const orbitTask = await ctx.user.client
      .from("tasks")
      .insert({ owner_id: ctx.ownerId, title: "Buy groceries", source: "orbit" })
      .select("id")
      .single();
    expect(orbitTask.error).toBeNull();

    const result = await exportAccountData(
      { kind: "user", userId: ctx.ownerId },
      {
        profiles: new SupabaseProfileRepository(ctx.user.client),
        areas: new SupabaseLifeAreaRepository(ctx.user.client),
        basics: new SupabaseBasicsRepository(ctx.user.client),
        places: new SupabasePlaceRepository(ctx.user.client),
        habits: new SupabaseHabitRepository(ctx.user.client),
        people: new SupabasePeopleRepository(ctx.user.client),
        checklist: new SupabaseChecklistRepository(ctx.user.client),
        hidden: new SupabaseHiddenSuggestionRepository(ctx.user.client),
        chat: new SupabaseAskChatRepository(ctx.user.client),
        examples: new SupabaseAreaExampleRepository(ctx.user.client),
        connections: ctx.connections,
        sources: ctx.sources,
        items: ctx.items,
        events,
        imports,
      },
      NOW,
    );

    expect(result.imports).toMatchObject([
      { provider: "google", externalId: "ev-1", calendarName: "Personal", eventId: id },
    ]);
    expect(result.events).toMatchObject([
      { id, title: "Lecture", rule: { freq: "weekly", days: ["MO"] } },
    ]);
    // Export = every owned row: an Orbit task is in it too.
    expect(result.tasks).toMatchObject([
      { id: orbitTask.data!.id, title: "Buy groceries", source: "orbit" },
    ]);
  });

  it("import_events writes each new event's extras", async () => {
    const ctx = await setup("google", ["cal-1"]);
    const area = async (name: string) => {
      const res = await ctx.user.client
        .from("life_areas")
        .insert({
          owner_id: ctx.ownerId,
          name,
          kind: "custom",
          color: "#112233",
          weight: 5,
          sort_order: 0,
        })
        .select("id")
        .single();
      expect(res.error).toBeNull();
      return res.data!.id as LifeAreaId;
    };
    const [main, x1, x2, x3] = [
      await area("Main"),
      await area("X1"),
      await area("X2"),
      await area("X3"),
    ];
    const events = new SupabaseEventRepository(ctx.user.client);
    const event = (title: string, alsoLifeAreaIds: LifeAreaId[]): NewEvent => ({
      id: events.newId(),
      timing: { kind: "all_day", startDate: day("2026-12-08"), endDate: day("2026-12-09") },
      title,
      notes: null,
      location: null,
      meetingLink: null,
      busy: true,
      cancelled: false,
      lifeAreaId: main,
      alsoLifeAreaIds,
      areaGuess: "unsure",
      areaSetByUser: false,
      taskId: null,
      rule: null,
      recurringEventId: null,
      originalStart: null,
    });
    const importOf = (e: NewEvent, externalId: string) => ({
      provider: "google" as const,
      calendarExternalId: "cal-1",
      externalId,
      icalUid: null,
      calendarSourceId: ctx.source("cal-1").id,
      calendarName: "Personal",
      eventId: e.id,
    });
    const [three, one] = [event("Gym with Sam", [x1, x2, x3]), event("Lunch", [x1])];
    await new SupabaseImportRepository(ctx.user.client).commit(ctx.ownerId, {
      events: [three, one],
      imports: [importOf(three, "e-1"), importOf(one, "e-2")],
      replace: [],
    });
    // The daily job (admin client) seeing e-1 again adds nothing, not even extras.
    const again = event("Gym with Sam", [x2]);
    const n = await new SupabaseImportRepository(adminClient()).commit(ctx.ownerId, {
      events: [again],
      imports: [importOf(again, "e-1")],
      replace: [],
    });
    expect(n).toBe(0);

    const saved = new Map((await events.listAll(ctx.ownerId)).map((e) => [e.id, e]));
    expect(saved.size).toBe(2);
    expect([...saved.get(three.id)!.alsoLifeAreaIds].sort()).toEqual([x1, x2, x3].sort());
    expect(saved.get(one.id)!.alsoLifeAreaIds).toEqual([x1]);
  });

  it("listAll returns all the owner's tasks, any source and whatever their dates, and no one else's", async () => {
    const [a, b] = [await setup("canvas", ["feed"]), await setup("canvas", ["feed"])];
    for (const ctx of [a, b]) {
      await ctx.items.upsertTasks(
        ctx.ownerId,
        ctx.source("feed"),
        [task("undated"), task("long-ago", dueOn("2019-03-10"))],
        NOW,
      );
      const orbit = await ctx.user.client
        .from("tasks")
        .insert({ owner_id: ctx.ownerId, title: "Buy groceries", source: "orbit" });
      expect(orbit.error).toBeNull();
    }
    // Under the service role (no RLS) the owner filter alone keeps B's rows out.
    for (const items of [a.items, new SupabaseSyncedItemRepository(adminClient())]) {
      const { tasks } = await items.listAll(a.ownerId);
      expect(tasks.map((t) => [t.source, t.externalId, t.calendarSourceId]).sort()).toEqual([
        ["canvas", "long-ago", a.source("feed").id],
        ["canvas", "undated", a.source("feed").id],
        ["orbit", null, null],
      ]);
    }
  });

  it("listRange returns tasks due in the range", async () => {
    const ctx = await setup("canvas", ["feed"]);
    const source = ctx.source("feed");
    // Nov 1 in New York is the 25-hour fall-back day.
    const range = { start: at("2026-11-01T04:00:00.000Z"), end: at("2026-11-02T05:00:00.000Z") };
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

    const { tasks } = await ctx.items.listRange(ctx.ownerId, range);

    expect(tasks.map((t) => t.externalId).sort()).toEqual(["due-inside", "due-on-day"]);
    expect(tasks.find((t) => t.externalId === "due-on-day")).toMatchObject({
      ...task("due-on-day", dueOn("2026-11-01")),
      id: expect.any(String),
      calendarSourceId: source.id,
      status: "todo",
      source: "canvas",
      block: null,
    });
  });

  it("reads a task's block: the event whose task_id is the task", async () => {
    const ctx = await setup("canvas", ["feed"]);
    await ctx.items.upsertTasks(
      ctx.ownerId,
      ctx.source("feed"),
      [
        task("blocked", dueAt("2026-11-01T16:00:00.000Z")),
        task("loose", dueAt("2026-11-01T17:00:00.000Z")),
      ],
      NOW,
    );
    const { data: rows } = await adminClient()
      .from("tasks")
      .select("id, external_id")
      .eq("owner_id", ctx.ownerId);
    const taskId = rows?.find((r) => r.external_id === "blocked")?.id ?? "";
    const { data: ev, error } = await adminClient()
      .from("events")
      .insert({
        owner_id: ctx.ownerId,
        title: "Work on it",
        start_at: "2026-11-01T18:00:00.000Z",
        end_at: "2026-11-01T19:00:00.000Z",
        time_zone: "America/New_York",
        task_id: taskId,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    const range = { start: at("2026-11-01T04:00:00.000Z"), end: at("2026-11-02T05:00:00.000Z") };
    for (const { tasks } of [
      await ctx.items.listRange(ctx.ownerId, range),
      await ctx.items.listAll(ctx.ownerId),
    ]) {
      expect(tasks.find((t) => t.externalId === "blocked")?.block).toEqual({
        eventId: ev?.id,
        start: "2026-11-01T18:00:00Z",
        end: "2026-11-01T19:00:00Z",
      });
      expect(tasks.find((t) => t.externalId === "loose")?.block).toBeNull();
    }
  });

  it("the daily job (admin client) imports a Google series and Canvas events once each", async () => {
    const ctx = await setup("google", ["cal-1", "feed"]);
    const db = adminClient();
    const importCtx = {
      deps: {
        events: new SupabaseEventRepository(db),
        imports: new SupabaseImportRepository(db),
        areas: new SupabaseLifeAreaRepository(db),
        google: {} as GoogleCalendarClient, // no unsupported rules here, so never called
        ...guessingDeps(db),
      },
      window: { timeMin: at("2026-11-01T00:00:00Z"), timeMax: at("2027-03-01T00:00:00Z") },
      viewerZone: NY,
      now: NOW,
    };
    const google = [
      {
        id: "s",
        iCalUID: "s@google.com",
        summary: "Databases",
        start: { dateTime: "2026-12-07T15:00:00Z", timeZone: "America/New_York" },
        end: { dateTime: "2026-12-07T16:00:00Z", timeZone: "America/New_York" },
        recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5", "EXDATE:20261214T150000Z"],
      },
      {
        id: "s_20261221T150000Z",
        recurringEventId: "s",
        originalStartTime: { dateTime: "2026-12-21T15:00:00Z" },
        updated: "2026-12-01T00:00:00Z",
        summary: "Databases (room change)",
        start: { dateTime: "2026-12-21T15:00:00Z" },
        end: { dateTime: "2026-12-21T16:00:00Z" },
      },
    ];
    const canvas = [
      {
        externalId: "event-calendar-event-1", // the Google class's duplicate: skipped
        draft: {
          timing: {
            kind: "timed" as const,
            start: at("2026-12-28T15:00:00Z"),
            end: at("2026-12-28T16:00:00Z"),
            timeZone: NY,
          },
          title: "CS3200 Intro to Databases [CS3200.MERGED.202710]",
          notes: null,
          location: null,
          meetingLink: null,
          busy: true,
        },
      },
      {
        externalId: "event-calendar-event-2",
        draft: {
          timing: {
            kind: "all_day" as const,
            startDate: day("2026-12-09"),
            endDate: day("2026-12-10"),
          },
          title: "Reading day",
          notes: null,
          location: null,
          meetingLink: null,
          busy: true,
        },
      },
    ];

    expect(await importGoogle(ctx.ownerId, ctx.source("cal-1"), google, importCtx)).toBe(3);
    expect(await importCanvas(ctx.ownerId, ctx.source("feed"), canvas, importCtx)).toBe(1);
    expect(await importGoogle(ctx.ownerId, ctx.source("cal-1"), google, importCtx)).toBe(0);
    expect(await importCanvas(ctx.ownerId, ctx.source("feed"), canvas, importCtx)).toBe(0);

    const { data: events } = await ctx.user.client
      .from("events")
      .select("title, recurrence, recurring_event_id, cancelled")
      .order("title")
      // The series and its cancelled exception share a title; the series (no parent) comes first.
      .order("recurring_event_id", { nullsFirst: true });
    expect(events).toEqual([
      expect.objectContaining({ title: "Databases", recurrence: expect.stringContaining("RRULE") }),
      expect.objectContaining({ title: "Databases", cancelled: true }),
      expect.objectContaining({ title: "Databases (room change)", cancelled: false }),
      expect.objectContaining({ title: "Reading day", recurrence: null }),
    ]);
    const { data: imports } = await ctx.user.client
      .from("imports")
      .select("provider, external_id, event_id, calendar_source_id, calendar_name")
      .order("external_id");
    expect(imports).toHaveLength(5);
    expect(imports!.find((r) => r.external_id === "event-calendar-event-1")).toMatchObject({
      provider: "canvas",
      event_id: null,
      calendar_source_id: ctx.source("feed").id,
      calendar_name: "feed",
    });
  });

  it("a Google series over Canvas weeks the user sorted keeps each sorted week's areas", async () => {
    const ctx = await setup("google", ["cal-1", "feed"]);
    const area = async (name: string) => {
      const res = await ctx.user.client
        .from("life_areas")
        .insert({
          owner_id: ctx.ownerId,
          name,
          kind: "custom",
          color: "#112233",
          weight: 5,
          sort_order: 0,
        })
        .select("id")
        .single();
      expect(res.error).toBeNull();
      return res.data!.id as LifeAreaId;
    };
    const [school, friends] = [await area("School"), await area("Friends")];
    const db = adminClient();
    const importCtx = {
      deps: {
        events: new SupabaseEventRepository(db),
        imports: new SupabaseImportRepository(db),
        areas: new SupabaseLifeAreaRepository(db),
        google: {} as GoogleCalendarClient,
        ...guessingDeps(db),
      },
      window: { timeMin: at("2027-02-01T00:00:00Z"), timeMax: at("2027-04-15T00:00:00Z") },
      viewerZone: NY,
      now: NOW,
    };
    // Wednesdays 10:00 New York; DST starts 2027-03-14, between weeks 3 and 4.
    const weeks = [
      "2027-02-24T15:00:00Z",
      "2027-03-03T15:00:00Z",
      "2027-03-10T15:00:00Z",
      "2027-03-17T14:00:00Z",
      "2027-03-24T14:00:00Z",
    ];
    const canvas = weeks.map((start, i) => ({
      externalId: `event-calendar-event-quiz-${i + 1}`,
      draft: {
        timing: {
          kind: "timed" as const,
          start: at(start),
          end: at(new Date(Date.parse(start) + 30 * 60_000).toISOString().replace(".000Z", "Z")),
          timeZone: NY,
        },
        title: "Weekly Quiz [CS1800.MERGED.202730]",
        notes: null,
        location: null,
        meetingLink: null,
        busy: true,
      },
    }));
    expect(await importCanvas(ctx.ownerId, ctx.source("feed"), canvas, importCtx)).toBe(5);

    // The user sorts week 3 into School + Friends and week 5 into School.
    const { data: copies } = await ctx.user.client
      .from("events")
      .select("id, start_at")
      .order("start_at");
    const sort = async (id: string, main: LifeAreaId, extras: LifeAreaId[]) => {
      const res = await ctx.user.client
        .from("events")
        .update({ life_area_id: main, area_set_by_user: true, area_guess: null })
        .eq("id", id);
      expect(res.error).toBeNull();
      const rpc = await ctx.user.client.rpc("set_event_extras", {
        p_event_ids: [id],
        p_area_ids: extras,
      });
      expect(rpc.error).toBeNull();
    };
    await sort(copies![2]!.id, school, [friends]);
    await sort(copies![4]!.id, school, []);

    const google = [
      {
        id: "quiz",
        iCalUID: "quiz@google.com",
        summary: "Weekly Quiz",
        start: { dateTime: "2027-02-24T15:00:00Z", timeZone: "America/New_York" },
        end: { dateTime: "2027-02-24T15:30:00Z", timeZone: "America/New_York" },
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=10"],
      },
    ];
    // The series and the two sorted weeks as its exceptions.
    expect(await importGoogle(ctx.ownerId, ctx.source("cal-1"), google, importCtx)).toBe(3);

    const deps = {
      areas: new SupabaseLifeAreaRepository(ctx.user.client),
      sources: new SupabaseCalendarSourceRepository(ctx.user.client),
      items: new SupabaseSyncedItemRepository(ctx.user.client),
      events: new SupabaseEventRepository(ctx.user.client),
    };
    const quizzes = async (from: string, to: string) => {
      const { days } = await calendarDays(
        ctx.ownerId,
        { from: day(from), to: day(to) },
        NOW,
        NY,
        deps,
      );
      return days.flatMap((d) => d.timed).filter((item) => item.title.startsWith("Weekly Quiz"));
    };
    const { data: seriesRow } = await ctx.user.client
      .from("events")
      .select("life_area_id, event_extra_areas(life_area_id)")
      .not("recurrence", "is", null)
      .single();

    const week3 = await quizzes("2027-03-08", "2027-03-15");
    expect(week3).toHaveLength(1);
    expect(week3[0]).toMatchObject({
      title: "Weekly Quiz",
      lifeAreaId: school,
      alsoLifeAreaIds: [friends],
      areaGuess: null,
      timing: { start: "2027-03-10T15:00:00Z" },
    });
    const week4 = await quizzes("2027-03-15", "2027-03-22");
    expect(week4).toHaveLength(1);
    expect(week4[0]).toMatchObject({
      title: "Weekly Quiz",
      lifeAreaId: seriesRow!.life_area_id,
      alsoLifeAreaIds: seriesRow!.event_extra_areas.map((x) => x.life_area_id),
      timing: { start: "2027-03-17T14:00:00Z" },
    });
    const week5 = await quizzes("2027-03-22", "2027-03-29");
    expect(week5).toMatchObject([{ lifeAreaId: school, alsoLifeAreaIds: [] }]);
  });
});
