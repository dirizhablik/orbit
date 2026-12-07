import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { syncConnection, syncIfStale, syncNow } from "@/modules/integrations/application/sync";
import type { CanvasIcalItem, Connection } from "@/modules/integrations/domain";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import { DomainError, type TimeZoneId } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";
import { FakeProfileRepository, newProfile, NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, type FakeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const noLog = () => {};
const FEED = "https://school.instructure.com/feeds/calendars/user_abc123.ics";
const LATER = instant("2026-12-04T11:00:00Z");

const gEvent = (id: string, start: string, end: string, extra: object = {}) => ({
  id,
  iCalUID: `${id}@google.com`,
  summary: "Lecture",
  start: { dateTime: start },
  end: { dateTime: end },
  ...extra,
});

const assignment = (uid: string, at: string, summary = "Essay [ENG101]"): CanvasIcalItem => ({
  uid: `event-assignment-${uid}`,
  summary,
  description: null,
  url: null,
  start: { at: instant(at), timeZone: zone("UTC") },
  end: null,
});

let deps: FakeIntegrationDeps;
beforeEach(() => {
  deps = makeIntegrationDeps();
});

async function seedGoogle(
  calendars: Array<{ externalId: string; included: boolean; timeZone?: TimeZoneId | null }>,
): Promise<Connection> {
  const connection = await deps.connections.upsert(USER_ID, "google", "sam@example.com", NOW);
  await deps.secrets.put(USER_ID, connection.id, "refresh-1");
  await deps.sources.upsertMany(
    USER_ID,
    connection.id,
    calendars.map((c) => ({
      externalId: c.externalId,
      name: c.externalId,
      color: null,
      timeZone: c.timeZone ?? null,
      included: c.included,
      defaultLifeAreaId: null,
    })),
  );
  // Google lists every seeded calendar, so the per-sync list refresh keeps them all.
  deps.google.calendars = calendars.map((c) => ({
    externalId: c.externalId,
    name: c.externalId,
    color: null,
    primary: false,
    timeZone: c.timeZone ?? zone("UTC"),
  }));
  return connection;
}

async function seedCanvas(): Promise<Connection> {
  const connection = await deps.connections.upsert(USER_ID, "canvas", null, NOW);
  await deps.secrets.put(USER_ID, connection.id, FEED);
  await deps.sources.upsertMany(USER_ID, connection.id, [
    {
      externalId: "feed",
      name: "Canvas",
      color: null,
      timeZone: null,
      included: true,
      defaultLifeAreaId: null,
    },
  ]);
  return connection;
}

const timedDraft = (externalId: string, start: string, end: string) => ({
  externalId,
  icalUid: null,
  etag: null,
  timing: {
    kind: "timed" as const,
    start: instant(start),
    end: instant(end),
    timeZone: zone("UTC"),
  },
  title: "Old lecture",
  notes: null,
  location: null,
  busy: true,
  cancelled: false,
});

const source = (externalId: string) => deps.sources.rows.find((s) => s.externalId === externalId)!;

describe("syncConnection: Google", () => {
  it("first Google sync pulls the window and stores the sync token", async () => {
    const connection = await seedGoogle([
      { externalId: "primary", included: true },
      { externalId: "skipped", included: false },
    ]);
    deps.google.pages.set("primary", [
      {
        items: [gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
        nextSyncToken: "t1",
      },
    ]);

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: true, failure: null });
    expect(deps.google.listEventsCalls).toEqual([
      {
        calendarId: "primary",
        query: { timeMin: "2026-10-09T10:00:00.000Z", timeMax: "2027-06-04T10:00:00.000Z" },
      },
    ]);
    expect(source("primary")).toMatchObject({
      syncToken: "t1",
      lastSyncedAt: NOW,
      windowPulledAt: NOW,
    });
    expect(deps.items.events.map((e) => e.externalId)).toEqual(["e1"]);
    expect(deps.connections.rows[0]).toMatchObject({
      status: "active",
      lastSyncedAt: NOW,
      syncStartedAt: null,
    });
  });

  it("maps events in the calendar's zone, else the profile's", async () => {
    deps.profiles = new FakeProfileRepository(newProfile({ timeZone: zone("Europe/Berlin") }));
    const connection = await seedGoogle([
      { externalId: "nyc", included: true, timeZone: zone("America/New_York") },
      { externalId: "nozone", included: true, timeZone: null },
    ]);
    const page = (id: string) => ({
      items: [gEvent(id, "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
      nextSyncToken: "t",
    });
    deps.google.pages.set("nyc", [page("a")]);
    deps.google.pages.set("nozone", [page("b")]);
    // Google always gives a listed calendar a zone; only stored sources can lack one.
    deps.google.listCalendarsError = new IntegrationError("google_unavailable");

    await syncConnection(USER_ID, connection.id, deps, NOW);

    const zoneOf = (id: string) => {
      const timing = deps.items.events.find((e) => e.externalId === id)!.timing;
      return timing.kind === "timed" ? timing.timeZone : null;
    };
    expect(zoneOf("a")).toBe("America/New_York");
    expect(zoneOf("b")).toBe("Europe/Berlin");
  });

  it("next sync uses the token", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.pages.set("primary", [
      {
        items: [gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
        nextSyncToken: "t1",
      },
      { items: [{ id: "e1", status: "cancelled" }], nextSyncToken: "t2" },
    ]);

    await syncConnection(USER_ID, connection.id, deps, NOW);
    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: true, failure: null });
    expect(deps.google.listEventsCalls[1]?.query).toEqual({ syncToken: "t1" });
    expect(deps.items.events[0]?.cancelled).toBe(true);
    expect(source("primary").syncToken).toBe("t2");
  });

  it("a window pull 8 days old is redone, ignoring the token, and sweeps", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.sources.update(USER_ID, source("primary").id, {
      syncToken: "t-old",
      windowPulledAt: instant("2026-11-26T10:00:00Z"),
    });
    await deps.items.upsertEvents(
      USER_ID,
      source("primary"),
      [timedDraft("gone", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z")],
      NOW,
    );
    // Created long ago, beyond the old window's end, so only a fresh window pull brings it.
    deps.google.pages.set("primary", [
      {
        items: [gEvent("far", "2027-06-01T15:00:00Z", "2027-06-01T16:00:00Z")],
        nextSyncToken: "t-new",
      },
    ]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(deps.google.listEventsCalls[0]?.query).toEqual({
      timeMin: "2026-10-09T10:00:00.000Z",
      timeMax: "2027-06-04T10:00:00.000Z",
    });
    expect(deps.items.events.map((e) => e.externalId)).toEqual(["far"]);
    expect(source("primary")).toMatchObject({ syncToken: "t-new", windowPulledAt: NOW });
  });

  it("a window pull 6 days old keeps using the token", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const pulled = instant("2026-11-28T10:00:00Z");
    await deps.sources.update(USER_ID, source("primary").id, {
      syncToken: "t1",
      windowPulledAt: pulled,
    });
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "t2" }]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(deps.google.listEventsCalls[0]?.query).toEqual({ syncToken: "t1" });
    expect(source("primary")).toMatchObject({ syncToken: "t2", windowPulledAt: pulled });
  });

  it("a 410 clears the token and re-pulls without duplicates", async () => {
    const connection = await seedGoogle([
      { externalId: "primary", included: true },
      { externalId: "other", included: true },
    ]);
    const e1 = gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z");
    const e2 = gEvent("e2", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z");
    const o1 = gEvent("o1", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z");
    deps.google.pages.set("primary", [
      { items: [e1], nextSyncToken: "old" },
      new IntegrationError("google_sync_token_expired"),
      { items: [e1, e2], nextSyncToken: "fresh" },
    ]);
    deps.google.pages.set("other", [
      { items: [o1], nextSyncToken: "o-1" },
      { items: [], nextSyncToken: "o-2" },
    ]);

    await syncConnection(USER_ID, connection.id, deps, NOW);
    await syncConnection(USER_ID, connection.id, deps, LATER);

    const queries = (calendarId: string) =>
      deps.google.listEventsCalls.filter((c) => c.calendarId === calendarId).map((c) => c.query);
    expect(queries("primary")).toEqual([
      expect.objectContaining({ timeMin: expect.any(String) }),
      { syncToken: "old" },
      expect.objectContaining({ timeMin: expect.any(String) }),
    ]);
    expect(deps.items.events.map((e) => e.externalId).sort()).toEqual(["e1", "e2", "o1"]);
    expect(source("primary").syncToken).toBe("fresh");
    expect(deps.connections.rows[0]?.status).toBe("active");
    // The other calendar is untouched by primary's 410.
    expect(queries("other")).toEqual([
      expect.objectContaining({ timeMin: expect.any(String) }),
      { syncToken: "o-1" },
    ]);
    expect(source("other").syncToken).toBe("o-2");
    expect(deps.items.events.find((e) => e.externalId === "o1")?.cancelled).toBe(false);
  });

  it("a 410 re-pull deletes window events Google no longer has, keeping older history", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const e0 = gEvent("e0", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z");
    const e1 = gEvent("e1", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z");
    const w = gEvent("w", "2026-12-07T09:00:00Z", "2026-12-07T17:00:00Z");
    deps.google.pages.set("primary", [
      { items: [e0, e1, w], nextSyncToken: "old" },
      new IntegrationError("google_sync_token_expired"),
      // e0 was deleted while the token was dead; w is now a skipped type but still exists.
      { items: [e1, { ...w, eventType: "workingLocation" }], nextSyncToken: "fresh" },
    ]);
    await syncConnection(USER_ID, connection.id, deps, NOW);
    await deps.items.upsertEvents(
      USER_ID,
      source("primary"),
      [
        {
          externalId: "ancient",
          icalUid: null,
          etag: null,
          timing: {
            kind: "timed",
            start: instant("2026-09-01T15:00:00Z"),
            end: instant("2026-09-01T16:00:00Z"),
            timeZone: zone("UTC"),
          },
          title: "Old lecture",
          notes: null,
          location: null,
          busy: true,
          cancelled: false,
        },
      ],
      NOW,
    );

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: true, failure: null });
    expect(deps.items.events.map((e) => e.externalId).sort()).toEqual(["ancient", "e1", "w"]);
  });

  it("refreshes the calendar list: new calendars arrive unticked, choices are kept", async () => {
    await deps.areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.sources.update(USER_ID, source("primary").id, { included: false });
    deps.google.calendars.push({
      externalId: "gym-cal",
      name: "Gym sessions",
      color: null,
      primary: false,
      timeZone: zone("UTC"),
    });

    await syncConnection(USER_ID, connection.id, deps, NOW);

    const fitness = (await deps.areas.list(USER_ID)).find((a) => a.kind === "fitness")!.id;
    expect(source("primary").included).toBe(false);
    expect(source("gym-cal")).toMatchObject({ included: false, defaultLifeAreaId: fitness });
    expect(deps.google.listEventsCalls).toEqual([]);
  });

  it("a calendar Google no longer lists is unticked, emptied and its token cleared", async () => {
    const connection = await seedGoogle([
      { externalId: "primary", included: true },
      { externalId: "shared", included: true },
    ]);
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p1" }]);
    deps.google.pages.set("shared", [
      {
        items: [gEvent("s1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
        nextSyncToken: "s1",
      },
    ]);
    await syncConnection(USER_ID, connection.id, deps, NOW);
    deps.google.calendars = deps.google.calendars.filter((c) => c.externalId !== "shared");
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p2" }]);

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: true, failure: null });
    expect(source("shared")).toMatchObject({ included: false, syncToken: null });
    expect(deps.items.events).toEqual([]);
    expect(deps.google.listEventsCalls.filter((c) => c.calendarId === "shared")).toHaveLength(1);
    expect(deps.connections.rows[0]).toMatchObject({ status: "active", lastErrorCode: null });
  });

  it("an empty calendar list is a glitch, not every calendar gone", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.calendars = [];
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p1" }]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(source("primary")).toMatchObject({ included: true, syncToken: "p1" });
  });

  it("a calendar list failure still syncs the stored calendars and records the code", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.listCalendarsError = new IntegrationError("google_rate_limited");
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p1" }]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(source("primary").syncToken).toBe("p1");
    expect(deps.connections.rows[0]).toMatchObject({
      status: "error",
      lastErrorCode: "google_rate_limited",
    });
  });

  it("a calendar gone at Google (404) is retired without failing the connection", async () => {
    const connection = await seedGoogle([
      { externalId: "primary", included: true },
      { externalId: "deleted", included: true },
    ]);
    await deps.items.upsertEvents(
      USER_ID,
      source("deleted"),
      [timedDraft("d1", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z")],
      NOW,
    );
    await deps.sources.update(USER_ID, source("deleted").id, { syncToken: "d-old" });
    deps.google.pages.set("deleted", [new IntegrationError("google_calendar_gone")]);
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p1" }]);

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: true, failure: null });
    expect(source("deleted")).toMatchObject({ included: false, syncToken: null });
    expect(deps.items.events).toEqual([]);
    expect(source("primary").syncToken).toBe("p1");
    expect(deps.connections.rows[0]).toMatchObject({ status: "active", lastErrorCode: null });
  });

  it("invalid_grant when listing calendars sets needs_reauth", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.listCalendarsError = new IntegrationError("google_reauth");

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(deps.google.listEventsCalls).toEqual([]);
    expect(deps.connections.rows[0]?.status).toBe("needs_reauth");
  });

  it("invalid_grant sets needs_reauth and stops", async () => {
    const connection = await seedGoogle([
      { externalId: "a", included: true },
      { externalId: "b", included: true },
    ]);
    deps.google.pages.set("a", [new IntegrationError("google_reauth")]);
    deps.google.pages.set("b", [{ items: [], nextSyncToken: "tb" }]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(deps.google.listEventsCalls.map((c) => c.calendarId)).toEqual(["a"]);
    expect(deps.connections.rows[0]).toMatchObject({
      status: "needs_reauth",
      lastErrorCode: "google_reauth",
      lastSyncedAt: null,
      syncStartedAt: null,
    });
  });

  it("invalid_grant when minting the access token sets needs_reauth", async () => {
    const connection = await seedGoogle([{ externalId: "a", included: true }]);
    deps.google.accessTokenError = new IntegrationError("google_reauth");

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(deps.google.listEventsCalls).toEqual([]);
    expect(deps.connections.rows[0]?.status).toBe("needs_reauth");
  });

  it("one failing calendar does not stop the others", async () => {
    const connection = await seedGoogle([
      { externalId: "a", included: true },
      { externalId: "b", included: true },
    ]);
    deps.google.pages.set("a", [new IntegrationError("google_rate_limited")]);
    deps.google.pages.set("b", [
      {
        items: [gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
        nextSyncToken: "tb",
      },
    ]);

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: true, failure: "google_rate_limited" });
    expect(deps.items.events.map((e) => e.externalId)).toEqual(["e1"]);
    expect(source("b").syncToken).toBe("tb");
    expect(source("a").syncToken).toBeNull();
    expect(deps.connections.rows[0]).toMatchObject({
      status: "error",
      lastErrorCode: "google_rate_limited",
    });
  });

  it("an unexpected error is recorded as sync_failed without its message", async () => {
    const connection = await seedGoogle([
      { externalId: "a", included: true },
      { externalId: "b", included: true },
    ]);
    deps.google.pages.set("a", [new Error("Dinner with Alex at https://secret")]);
    deps.google.pages.set("b", [{ items: [], nextSyncToken: "tb" }]);

    await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(source("b").syncToken).toBe("tb");
    expect(deps.connections.rows[0]).toMatchObject({
      status: "error",
      lastErrorCode: "sync_failed",
    });
  });

  it("a held lease skips the run", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.connections.tryStartSync(USER_ID, connection.id, NOW, 120);

    const result = await syncConnection(
      USER_ID,
      connection.id,
      deps,
      instant("2026-12-04T10:01:00Z"),
    );

    expect(result).toEqual({ changed: false, failure: null });
    expect(deps.google.listEventsCalls).toEqual([]);
  });
});

describe("syncConnection: Canvas", () => {
  it("Canvas not_modified changes nothing", async () => {
    const connection = await seedCanvas();
    await deps.sources.update(USER_ID, source("feed").id, { etag: "etag-1" });
    deps.canvas.results = [{ status: "not_modified" }];

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: false, failure: null });
    expect(deps.canvas.calls).toEqual([{ url: FEED, etag: "etag-1" }]);
    expect(deps.items.tasks).toEqual([]);
    expect(source("feed").etag).toBe("etag-1");
    expect(deps.connections.rows[0]).toMatchObject({ status: "active", lastSyncedAt: NOW });
  });

  it("Canvas deletes only upcoming items missing from the feed", async () => {
    const connection = await seedCanvas();
    const lectureEvent: CanvasIcalItem = {
      uid: "event-calendar-event-9",
      summary: "Lecture [ENG101]",
      description: null,
      url: null,
      start: { at: instant("2026-12-08T15:00:00Z"), timeZone: zone("UTC") },
      end: { at: instant("2026-12-08T16:00:00Z"), timeZone: zone("UTC") },
    };
    deps.canvas.results = [
      {
        status: "ok",
        etag: "etag-1",
        items: [
          assignment("past", "2026-11-20T23:59:00Z"),
          assignment("future", "2026-12-10T23:59:00Z"),
          assignment("kept", "2026-12-11T23:59:00Z"),
          lectureEvent,
        ],
      },
      { status: "ok", etag: "etag-2", items: [assignment("kept", "2026-12-11T23:59:00Z")] },
    ];

    await syncConnection(USER_ID, connection.id, deps, NOW);
    expect(deps.items.tasks).toHaveLength(3);
    expect(deps.items.events).toHaveLength(1);

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: true, failure: null });
    expect(deps.items.tasks.map((t) => t.externalId).sort()).toEqual([
      "event-assignment-kept",
      "event-assignment-past",
    ]);
    expect(deps.items.events).toEqual([]);
    expect(deps.canvas.calls[1]?.etag).toBe("etag-1");
    expect(source("feed").etag).toBe("etag-2");
  });

  it("a re-sync keeps a task's done status", async () => {
    const connection = await seedCanvas();
    deps.canvas.results = [
      { status: "ok", etag: null, items: [assignment("a1", "2026-12-10T23:59:00Z")] },
      {
        status: "ok",
        etag: null,
        items: [assignment("a1", "2026-12-12T23:59:00Z", "Essay v2 [ENG101]")],
      },
    ];

    await syncConnection(USER_ID, connection.id, deps, NOW);
    deps.items.tasks[0]!.status = "done";
    await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(deps.items.tasks).toHaveLength(1);
    expect(deps.items.tasks[0]).toMatchObject({ status: "done", title: "Essay v2 [ENG101]" });
  });

  it("a Canvas fetch error is stored as its code", async () => {
    const connection = await seedCanvas();
    deps.canvas.results = [new IntegrationError("canvas_unreachable")];

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: false, failure: "canvas_unreachable" });
    expect(deps.connections.rows[0]).toMatchObject({
      status: "error",
      lastErrorCode: "canvas_unreachable",
      syncStartedAt: null,
    });
  });
});

describe("syncIfStale / syncNow", () => {
  it("syncIfStale skips fresh and needs_reauth connections", async () => {
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.connections.finishSync(USER_ID, google.id, {
      ok: false,
      code: "google_reauth",
      status: "needs_reauth",
    });
    const canvas = await seedCanvas();
    await deps.connections.finishSync(USER_ID, canvas.id, {
      ok: true,
      at: instant("2026-12-04T09:58:00Z"),
    });

    expect(await syncIfStale(actor, deps, NOW, noLog)).toEqual({ changed: false });
    expect(deps.canvas.calls).toEqual([]);
    expect(deps.google.listEventsCalls).toEqual([]);

    deps.canvas.results = [
      { status: "ok", etag: null, items: [assignment("a1", "2026-12-10T23:59:00Z")] },
    ];
    expect(await syncIfStale(actor, deps, instant("2026-12-04T10:03:00Z"), noLog)).toEqual({
      changed: true,
    });
    expect(deps.canvas.calls).toHaveLength(1);
    expect(deps.google.listEventsCalls).toEqual([]);
  });

  it("syncNow ignores staleness but still skips needs_reauth", async () => {
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.connections.finishSync(USER_ID, google.id, {
      ok: false,
      code: "google_reauth",
      status: "needs_reauth",
    });
    const canvas = await seedCanvas();
    await deps.connections.finishSync(USER_ID, canvas.id, { ok: true, at: NOW });
    deps.canvas.results = [{ status: "not_modified" }];

    await syncNow(actor, deps, NOW, noLog);

    expect(deps.canvas.calls).toHaveLength(1);
    expect(deps.google.listEventsCalls).toEqual([]);
  });

  it("one connection's storage failure doesn't hide another's changes", async () => {
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    await seedCanvas();
    deps.canvas.results = [
      { status: "ok", etag: null, items: [assignment("a1", "2026-12-10T23:59:00Z")] },
    ];
    const tryStart = deps.connections.tryStartSync.bind(deps.connections);
    vi.spyOn(deps.connections, "tryStartSync").mockImplementation((owner, id, at, lease) =>
      id === google.id
        ? Promise.reject(new DomainError("storage_failed", "connections update failed: 08006"))
        : tryStart(owner, id, at, lease),
    );
    const log = vi.fn();

    expect(await syncNow(actor, deps, NOW, log)).toEqual({ changed: true });
    expect(deps.items.tasks).toHaveLength(1);
    // Id and code only: never the error's message.
    expect(log).toHaveBeenCalledExactlyOnceWith({
      connectionId: google.id,
      code: "storage_failed",
    });
  });

  it("requires an actor", async () => {
    await expect(syncIfStale(null, deps, NOW, noLog)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});
