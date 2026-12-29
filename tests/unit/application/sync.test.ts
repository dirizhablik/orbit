import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { syncConnection, syncIfStale, syncNow } from "@/modules/integrations/application/sync";
import type { CanvasIcalItem, Connection } from "@/modules/integrations/domain";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import { DomainError, type TimeZoneId } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";
import { FakeProfileRepository, newProfile, NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeIntegrationDeps } from "./integrations-fakes";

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

const source = (externalId: string) => deps.sources.rows.find((s) => s.externalId === externalId)!;
/** External ids imported with an event, sorted. */
const imported = () =>
  deps.imports.rows
    .filter((r) => r.eventId !== null)
    .map((r) => r.externalId)
    .sort();
const eventOf = (externalId: string) => {
  const id = deps.imports.rows.find((r) => r.externalId === externalId)?.eventId;
  return deps.events.rows.find((e) => e.id === id)!;
};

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
    expect(imported()).toEqual(["e1"]);
    expect(deps.imports.rows[0]).toMatchObject({
      provider: "google",
      calendarExternalId: "primary",
      calendarName: "primary",
      calendarSourceId: source("primary").id,
      icalUid: "e1@google.com",
    });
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
      const timing = eventOf(id).timing;
      return timing.kind === "timed" ? timing.timeZone : null;
    };
    expect(zoneOf("a")).toBe("America/New_York");
    expect(zoneOf("b")).toBe("Europe/Berlin");
  });

  it("next sync uses the token; a cancel at Google doesn't touch the imported event", async () => {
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

    expect(result).toEqual({ changed: false, failure: null });
    expect(deps.google.listEventsCalls[1]?.query).toEqual({ syncToken: "t1" });
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.events.rows[0]?.cancelled).toBe(false);
    expect(source("primary").syncToken).toBe("t2");
  });

  it("a window pull 8 days old is redone, ignoring the token", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.sources.update(USER_ID, source("primary").id, {
      syncToken: "t-old",
      windowPulledAt: instant("2026-11-26T10:00:00Z"),
    });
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
    expect(imported()).toEqual(["far"]);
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
    expect(imported()).toEqual(["e1", "e2", "o1"]);
    expect(deps.events.rows).toHaveLength(3);
    expect(source("primary").syncToken).toBe("fresh");
    expect(deps.connections.rows[0]?.status).toBe("active");
    // The other calendar is untouched by primary's 410.
    expect(queries("other")).toEqual([
      expect.objectContaining({ timeMin: expect.any(String) }),
      { syncToken: "o-1" },
    ]);
    expect(source("other").syncToken).toBe("o-2");
    expect(eventOf("o1").cancelled).toBe(false);
  });

  it("an event missing from the next pull stays", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const e0 = gEvent("e0", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z");
    const e1 = gEvent("e1", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z");
    deps.google.pages.set("primary", [
      { items: [e0, e1], nextSyncToken: "old" },
      new IntegrationError("google_sync_token_expired"),
      // e0 was deleted at Google while the token was dead.
      { items: [e1], nextSyncToken: "fresh" },
    ]);
    await syncConnection(USER_ID, connection.id, deps, NOW);

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: false, failure: null });
    expect(imported()).toEqual(["e0", "e1"]);
    expect(deps.events.rows).toHaveLength(2);
  });

  it("a window pull imports a series once; the same page again imports nothing", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const series = gEvent("s", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z", {
      recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE:20261214T150000Z"],
    });
    const moved = gEvent("s_20261221T150000Z", "2026-12-21T17:00:00Z", "2026-12-21T18:00:00Z", {
      recurringEventId: "s",
      originalStartTime: { dateTime: "2026-12-21T15:00:00Z" },
      updated: "2026-12-01T00:00:00Z",
    });
    const page = { items: [series, moved], nextSyncToken: "t" };
    deps.google.pages.set("primary", [
      page,
      new IntegrationError("google_sync_token_expired"),
      page,
    ]);

    const first = await syncConnection(USER_ID, connection.id, deps, NOW);
    const rows = structuredClone(deps.events.rows);
    const second = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(first.changed).toBe(true);
    // The series, its EXDATE as a cancelled exception, and the moved occurrence.
    expect(rows).toHaveLength(3);
    expect(rows.filter((e) => e.rule !== null)).toHaveLength(1);
    const seriesId = eventOf("s").id;
    expect(rows.filter((e) => e.recurringEventId === seriesId)).toEqual([
      expect.objectContaining({ cancelled: false, originalStart: "2026-12-21T15:00:00Z" }),
      expect.objectContaining({ cancelled: true, originalStart: "2026-12-14T15:00:00Z" }),
    ]);
    // One commit per calendar batch.
    expect(deps.imports.commits).toHaveLength(1);
    expect(second.changed).toBe(false);
    expect(deps.events.rows).toEqual(rows);
  });

  it("an event deleted after import is not brought back by a window re-pull", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const e1 = gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z");
    deps.google.pages.set("primary", [
      { items: [e1], nextSyncToken: "old" },
      new IntegrationError("google_sync_token_expired"),
      { items: [e1], nextSyncToken: "fresh" },
    ]);
    await syncConnection(USER_ID, connection.id, deps, NOW);
    deps.events.delete(USER_ID, eventOf("e1").id);

    await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(deps.events.rows).toEqual([]);
    expect(deps.imports.rows).toEqual([
      expect.objectContaining({ externalId: "e1", eventId: null }),
    ]);
  });

  it("an unsupported rule's instances are imported, and the next pull adds the newly reached ones", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    const master = gEvent("m", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z", {
      recurrence: ["RRULE:FREQ=WEEKLY;BYSETPOS=1;BYDAY=MO,TU"],
    });
    const instance = (day: string) =>
      gEvent(
        `m_${day}T150000Z`,
        `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T15:00:00Z`,
        `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T16:00:00Z`,
        {
          recurringEventId: "m",
          originalStartTime: {
            dateTime: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T15:00:00Z`,
          },
        },
      );
    deps.google.pages.set("primary", [
      { items: [master], nextSyncToken: "old" },
      new IntegrationError("google_sync_token_expired"),
      { items: [master], nextSyncToken: "fresh" },
    ]);
    deps.google.instances.set("m", [
      [instance("20261207"), instance("20261214")],
      [instance("20261207"), instance("20261214"), instance("20261221")],
    ]);

    await syncConnection(USER_ID, connection.id, deps, NOW);
    expect(imported()).toEqual(["m_20261207T150000Z", "m_20261214T150000Z"]);

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result.changed).toBe(true);
    expect(imported()).toEqual(["m_20261207T150000Z", "m_20261214T150000Z", "m_20261221T150000Z"]);
    // The master itself is never recorded, so every window pull asks again.
    expect(deps.imports.rows.some((r) => r.externalId === "m")).toBe(false);
    expect(deps.events.rows.every((e) => e.rule === null && e.recurringEventId === null)).toBe(
      true,
    );
    expect(deps.google.listInstancesCalls).toEqual([
      {
        calendarId: "primary",
        eventId: "m",
        window: { timeMin: "2026-10-09T10:00:00.000Z", timeMax: "2027-06-04T10:00:00.000Z" },
      },
      expect.objectContaining({ eventId: "m" }),
    ]);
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

  it("a calendar Google no longer lists is unticked and its token cleared; its events stay", async () => {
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
    expect(imported()).toEqual(["s1"]);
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

  it("retiring a calendar deleted at Google keeps its events", async () => {
    const connection = await seedGoogle([
      { externalId: "primary", included: true },
      { externalId: "deleted", included: true },
    ]);
    await seedImported(deps, source("deleted"), "d1");
    await deps.sources.update(USER_ID, source("deleted").id, { syncToken: "d-old" });
    deps.google.pages.set("deleted", [new IntegrationError("google_calendar_gone")]);
    deps.google.pages.set("primary", [{ items: [], nextSyncToken: "p1" }]);

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: true, failure: null });
    expect(source("deleted")).toMatchObject({ included: false, syncToken: null });
    expect(imported()).toEqual(["d1"]);
    expect(deps.events.rows).toHaveLength(1);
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
    expect(imported()).toEqual(["e1"]);
    expect(source("b").syncToken).toBe("tb");
    expect(source("a").syncToken).toBeNull();
    expect(deps.connections.rows[0]).toMatchObject({
      status: "error",
      lastErrorCode: "google_rate_limited",
    });
  });

  it("a failed import commit leaves the sync token unchanged, so the page is pulled again", async () => {
    const connection = await seedGoogle([{ externalId: "primary", included: true }]);
    await deps.sources.update(USER_ID, source("primary").id, {
      syncToken: "t0",
      windowPulledAt: NOW,
    });
    deps.google.pages.set("primary", [
      {
        items: [gEvent("e1", "2026-12-05T15:00:00Z", "2026-12-05T16:00:00Z")],
        nextSyncToken: "t1",
      },
    ]);
    vi.spyOn(deps.imports, "commit").mockRejectedValue(
      new DomainError("storage_failed", "import_events failed: 08006"),
    );

    const result = await syncConnection(USER_ID, connection.id, deps, NOW);

    expect(result).toEqual({ changed: false, failure: "sync_failed" });
    expect(source("primary").syncToken).toBe("t0");
    expect(deps.events.rows).toEqual([]);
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

  it("Canvas deletes only upcoming due items missing from the feed; its events stay", async () => {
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
    expect(deps.events.rows).toHaveLength(1);

    const result = await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(result).toEqual({ changed: true, failure: null });
    expect(deps.items.tasks.map((t) => t.externalId).sort()).toEqual([
      "event-assignment-kept",
      "event-assignment-past",
    ]);
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.canvas.calls[1]?.etag).toBe("etag-1");
    expect(source("feed").etag).toBe("etag-2");
  });

  it("Canvas: the fixture's event is imported once; a changed title on the next fetch changes nothing; its due items still sync as Stage 2", async () => {
    const connection = await seedCanvas();
    const lecture = (summary: string): CanvasIcalItem => ({
      uid: "event-calendar-event-9",
      summary,
      description: null,
      url: null,
      start: { at: instant("2026-12-08T15:00:00Z"), timeZone: zone("UTC") },
      end: { at: instant("2026-12-08T16:00:00Z"), timeZone: zone("UTC") },
    });
    deps.canvas.results = [
      {
        status: "ok",
        etag: "etag-1",
        items: [lecture("Lecture [ENG101]"), assignment("a1", "2026-12-10T23:59:00Z")],
      },
      {
        status: "ok",
        etag: "etag-2",
        items: [
          lecture("Lecture moved [ENG101]"),
          assignment("a1", "2026-12-10T23:59:00Z", "Essay v2 [ENG101]"),
        ],
      },
    ];

    await syncConnection(USER_ID, connection.id, deps, NOW);
    await syncConnection(USER_ID, connection.id, deps, LATER);

    expect(deps.events.rows).toEqual([
      expect.objectContaining({ title: "Lecture [ENG101]", busy: true, areaSetByUser: false }),
    ]);
    expect(deps.imports.rows).toEqual([
      expect.objectContaining({
        provider: "canvas",
        calendarExternalId: "feed",
        externalId: "event-calendar-event-9",
        icalUid: "event-calendar-event-9",
        calendarName: "Canvas",
      }),
    ]);
    expect(deps.items.tasks).toEqual([expect.objectContaining({ title: "Essay v2 [ENG101]" })]);
  });

  it("a Canvas event at the time of an existing Google class is skipped", async () => {
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.pages.set("primary", [
      {
        items: [
          gEvent("db", "2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z", { summary: "Databases" }),
        ],
        nextSyncToken: "t",
      },
    ]);
    await syncConnection(USER_ID, google.id, deps, NOW);
    const canvas = await seedCanvas();
    deps.canvas.results = [
      {
        status: "ok",
        etag: null,
        items: [
          {
            uid: "event-calendar-event-1",
            summary: "CS3200 Intro to Databases [CS3200.MERGED.202710]",
            description: null,
            url: null,
            start: { at: instant("2026-12-08T15:00:00Z"), timeZone: zone("UTC") },
            end: { at: instant("2026-12-08T16:00:00Z"), timeZone: zone("UTC") },
          },
        ],
      },
    ];

    await syncConnection(USER_ID, canvas.id, deps, NOW);

    expect(deps.events.rows.map((e) => e.title)).toEqual(["Databases"]);
    expect(deps.imports.rows.find((r) => r.provider === "canvas")).toMatchObject({
      externalId: "event-calendar-event-1",
      eventId: null,
    });
  });

  it("a Google class replaces its unedited Canvas copy", async () => {
    await seedCanvas();
    const canvasId = await seedImported(deps, source("feed"), "event-calendar-event-1", {
      title: "CS3200 Intro to Databases [CS3200.MERGED.202710]",
    });
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.pages.set("primary", [
      {
        items: [
          gEvent("db", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z", { summary: "Databases" }),
        ],
        nextSyncToken: "t",
      },
    ]);

    await syncConnection(USER_ID, google.id, deps, NOW);

    expect(deps.imports.commits.at(-1)?.replace).toEqual([canvasId]);
    expect(deps.events.rows.map((e) => e.title)).toEqual(["Databases"]);
  });

  it("withGuesses never overwrites areas the user set", async () => {
    await seedCanvas();
    await deps.areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    const [school, friends] = await deps.areas.list(USER_ID);
    await seedImported(deps, source("feed"), "event-calendar-event-1", {
      title: "CS3200 Intro to Databases [CS3200.MERGED.202710]",
      lifeAreaId: school!.id,
      alsoLifeAreaIds: [friends!.id],
      areaSetByUser: true,
    });
    const google = await seedGoogle([{ externalId: "primary", included: true }]);
    deps.google.pages.set("primary", [
      {
        items: [
          gEvent("db", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z", { summary: "Databases" }),
        ],
        nextSyncToken: "t",
      },
    ]);

    await syncConnection(USER_ID, google.id, deps, NOW);

    expect(deps.events.rows).toHaveLength(1);
    expect(deps.events.rows[0]).toMatchObject({
      lifeAreaId: school!.id,
      alsoLifeAreaIds: [friends!.id],
      areaSetByUser: true,
      areaGuess: null,
    });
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

  it.each([
    ["Google connected first", false],
    ["Canvas connected first", true],
  ])(
    "a Canvas copy of a Google class ends as one event, the Google copy (%s)",
    async (_label, canvasFirst) => {
      if (canvasFirst) await seedCanvas();
      await seedGoogle([{ externalId: "primary", included: true }]);
      if (!canvasFirst) await seedCanvas();
      deps.google.pages.set("primary", [
        {
          items: [
            gEvent("db", "2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z", { summary: "Databases" }),
          ],
          nextSyncToken: "t",
        },
      ]);
      deps.canvas.results = [
        {
          status: "ok",
          etag: null,
          items: [
            {
              uid: "event-calendar-event-1",
              summary: "CS3200 Intro to Databases [CS3200.MERGED.202710]",
              description: null,
              url: null,
              start: { at: instant("2026-12-08T15:00:00Z"), timeZone: zone("UTC") },
              end: { at: instant("2026-12-08T16:00:00Z"), timeZone: zone("UTC") },
            },
          ],
        },
      ];
      // A real commit takes a round trip, so a parallel sync could read before it lands.
      const commit = deps.imports.commit.bind(deps.imports);
      vi.spyOn(deps.imports, "commit").mockImplementation(async (owner, batch) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return commit(owner, batch);
      });

      expect(await syncNow(actor, deps, NOW, noLog)).toEqual({ changed: true });

      expect(deps.events.rows.map((e) => e.title)).toEqual(["Databases"]);
      // Both synced: the Canvas class is recorded as seen, with no event.
      expect(deps.imports.rows.find((r) => r.provider === "canvas")).toMatchObject({
        externalId: "event-calendar-event-1",
        eventId: null,
      });
    },
  );

  it("requires an actor", async () => {
    await expect(syncIfStale(null, deps, NOW, noLog)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});
