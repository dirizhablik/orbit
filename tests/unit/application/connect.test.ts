import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  completeGoogleConnect,
  connectCanvas,
  setCalendarSources,
} from "@/modules/integrations/application/connect";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { syncConnection } from "@/modules/integrations/application/sync";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import type { UserId } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";
import { NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "1c9d8e7f-6a5b-4c3d-8e2f-0a1b2c3d4e5f" as UserId;
const FEED = "https://school.instructure.com/feeds/calendars/user_abc123.ics";
const INPUT = { code: "c", verifier: "v", redirectUri: "https://orbit.test/cb" };

let deps: FakeIntegrationDeps;
beforeEach(async () => {
  deps = makeIntegrationDeps();
  await deps.areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
  deps.google.calendars = [
    {
      externalId: "sam@example.com",
      name: "Sam",
      color: "#123456",
      primary: true,
      timeZone: zone("America/New_York"),
    },
    {
      externalId: "gym-cal",
      name: "Gym sessions",
      color: null,
      primary: false,
      timeZone: zone("UTC"),
    },
  ];
});

const areaId = async (kind: string) =>
  (await deps.areas.list(USER_ID)).find((a) => a.kind === kind)!.id;
const source = (externalId: string) => deps.sources.rows.find((s) => s.externalId === externalId)!;

describe("completeGoogleConnect", () => {
  it("Google connect stores the refresh token and includes only the primary calendar", async () => {
    const connection = await completeGoogleConnect(actor, INPUT, deps, NOW);

    expect(connection).toMatchObject({ provider: "google", accountLabel: "sam@example.com" });
    expect(await deps.secrets.get(USER_ID, connection.id)).toBe("refresh-1");
    expect(source("sam@example.com")).toMatchObject({
      included: true,
      timeZone: "America/New_York",
      color: "#123456",
    });
    expect(source("gym-cal")).toMatchObject({
      included: false,
      defaultLifeAreaId: await areaId("fitness"),
    });
  });

  it("reconnect keeps existing calendar choices", async () => {
    await completeGoogleConnect(actor, INPUT, deps, NOW);
    await deps.sources.update(USER_ID, source("sam@example.com").id, { included: false });
    await deps.sources.update(USER_ID, source("gym-cal").id, {
      included: true,
      defaultLifeAreaId: null,
    });
    deps.google.calendars.push({
      externalId: "club",
      name: "Dance club",
      color: null,
      primary: false,
      timeZone: zone("UTC"),
    });

    await completeGoogleConnect(actor, INPUT, deps, NOW);

    expect(deps.sources.rows).toHaveLength(3);
    expect(source("sam@example.com").included).toBe(false);
    expect(source("gym-cal")).toMatchObject({ included: true, defaultLifeAreaId: null });
    expect(source("club")).toMatchObject({
      included: false,
      defaultLifeAreaId: await areaId("clubs"),
    });
  });

  it("reconnecting after a disconnect re-links the calendar's old imports", async () => {
    const first = await completeGoogleConnect(actor, INPUT, deps, NOW);
    await seedImported(deps, source("sam@example.com"), "e1");
    await deps.connections.delete(USER_ID, first.id);
    expect(deps.imports.rows[0]?.calendarSourceId).toBeNull();

    await completeGoogleConnect(actor, INPUT, deps, NOW);

    expect(deps.imports.rows[0]?.calendarSourceId).toBe(source("sam@example.com").id);
  });

  it("requires an actor", async () => {
    await expect(completeGoogleConnect(null, INPUT, deps, NOW)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});

describe("connectCanvas", () => {
  it("Canvas connect rejects a non-feed URL before any fetch", async () => {
    await expect(
      connectCanvas(actor, "https://evil.example/x.ics", deps, NOW),
    ).rejects.toMatchObject({
      code: "canvas_not_a_feed",
    });
    expect(deps.canvas.calls).toEqual([]);
    expect(deps.connections.rows).toEqual([]);
  });

  it("Canvas connect maps fetch errors to their code", async () => {
    deps.canvas.results = [new IntegrationError("canvas_blocked_address")];

    await expect(connectCanvas(actor, FEED, deps, NOW)).rejects.toMatchObject({
      code: "canvas_blocked_address",
    });
    expect(deps.connections.rows).toEqual([]);
    expect(deps.secrets.values.size).toBe(0);
  });

  it("Canvas connect stores the URL, one academic source, then syncs", async () => {
    const feed = {
      status: "ok" as const,
      etag: "e1",
      items: [
        {
          uid: "event-assignment-1",
          summary: "Essay [ENG101]",
          description: null,
          url: null,
          start: { at: instant("2026-12-10T23:59:00Z"), timeZone: zone("UTC") },
          end: null,
        },
      ],
    };
    deps.canvas.results = [feed, feed];

    const connection = await connectCanvas(actor, ` ${FEED} `, deps, NOW);

    expect(connection).toMatchObject({ provider: "canvas", status: "active", lastSyncedAt: NOW });
    expect(await deps.secrets.get(USER_ID, connection.id)).toBe(FEED);
    expect(deps.sources.rows).toEqual([
      expect.objectContaining({
        externalId: "feed",
        name: "Canvas",
        included: true,
        timeZone: null,
        defaultLifeAreaId: await areaId("academics"),
      }),
    ]);
    expect(deps.items.tasks).toHaveLength(1);
  });
});

describe("connectCanvas reconnect", () => {
  it("reconnecting after a disconnect re-links the feed's old imports", async () => {
    // Each connect test-fetches the feed, then syncs it.
    deps.canvas.results = Array.from({ length: 4 }, () => ({ status: "not_modified" as const }));
    const first = await connectCanvas(actor, FEED, deps, NOW);
    await seedImported(deps, source("feed"), "event-calendar-event-1");
    await deps.connections.delete(USER_ID, first.id);
    expect(deps.imports.rows[0]?.calendarSourceId).toBeNull();

    await connectCanvas(actor, FEED, deps, NOW);

    expect(deps.imports.rows[0]?.calendarSourceId).toBe(source("feed").id);
  });
});

describe("setCalendarSources", () => {
  async function connectWithEvent() {
    const connection = await completeGoogleConnect(actor, INPUT, deps, NOW);
    const primary = source("sam@example.com");
    await deps.sources.update(USER_ID, primary.id, { syncToken: "t1" });
    await seedImported(deps, primary, "e1");
    return connection;
  }

  it("setCalendarSources rejects another user's source", async () => {
    const otherConnection = await deps.connections.upsert(OTHER, "google", null, NOW);
    await deps.sources.upsertMany(OTHER, otherConnection.id, [
      {
        externalId: "x",
        name: "X",
        color: null,
        timeZone: null,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);
    const foreign = source("x");

    await expect(
      setCalendarSources(
        actor,
        [{ sourceId: foreign.id, included: false, defaultLifeAreaId: null }],
        deps,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(source("x").included).toBe(true);
  });

  it("rejects another user's area and malformed input", async () => {
    await completeGoogleConnect(actor, INPUT, deps, NOW);
    await deps.areas.insertMany(OTHER, DEFAULT_LIFE_AREAS.slice(0, 1), NOW);
    const foreignArea = (await deps.areas.list(OTHER))[0]!.id;
    const id = source("gym-cal").id;

    await expect(
      setCalendarSources(
        actor,
        [{ sourceId: id, included: true, defaultLifeAreaId: foreignArea }],
        deps,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      setCalendarSources(actor, [{ sourceId: "nope" }], deps, NOW),
    ).rejects.toMatchObject({
      code: "validation_failed",
    });
    expect(source("gym-cal").included).toBe(false);
  });

  it("unticking a Google calendar keeps its events and import rows", async () => {
    await connectWithEvent();
    const primary = source("sam@example.com");
    const gym = source("gym-cal");
    deps.google.pages.set("gym-cal", [{ items: [], nextSyncToken: "g1" }]);

    await setCalendarSources(
      actor,
      [
        { sourceId: primary.id, included: false, defaultLifeAreaId: null },
        { sourceId: gym.id, included: true, defaultLifeAreaId: null },
      ],
      deps,
      NOW,
    );

    expect(deps.events.rows).toHaveLength(1);
    expect(deps.imports.rows).toEqual([expect.objectContaining({ externalId: "e1" })]);
    expect(source("sam@example.com")).toMatchObject({ included: false, syncToken: null });
    expect(source("gym-cal")).toMatchObject({
      included: true,
      syncToken: "g1",
      defaultLifeAreaId: null,
    });
    expect(deps.google.listEventsCalls.map((c) => c.calendarId)).toEqual(["gym-cal"]);
  });

  it("ticking a calendar again drops its stale token and re-pulls the window", async () => {
    await completeGoogleConnect(actor, INPUT, deps, NOW);
    await deps.sources.update(USER_ID, source("gym-cal").id, { syncToken: "stale" });
    deps.google.pages.set("sam@example.com", [{ items: [], nextSyncToken: "p1" }]);
    deps.google.pages.set("gym-cal", [{ items: [], nextSyncToken: "g1" }]);

    await setCalendarSources(
      actor,
      [{ sourceId: source("gym-cal").id, included: true, defaultLifeAreaId: null }],
      deps,
      NOW,
    );

    const gymCall = deps.google.listEventsCalls.find((c) => c.calendarId === "gym-cal");
    expect(gymCall?.query).toEqual(expect.objectContaining({ timeMin: expect.any(String) }));
    expect(source("gym-cal").syncToken).toBe("g1");
  });

  it("unticking a calendar keeps its events and deletes its Canvas due items", async () => {
    const feed = {
      status: "ok" as const,
      etag: "e1",
      items: [
        {
          uid: "event-calendar-event-9",
          summary: "Lecture [ENG101]",
          description: null,
          url: null,
          start: { at: instant("2026-12-08T15:00:00Z"), timeZone: zone("UTC") },
          end: { at: instant("2026-12-08T16:00:00Z"), timeZone: zone("UTC") },
        },
        {
          uid: "event-assignment-1",
          summary: "Essay [ENG101]",
          description: null,
          url: null,
          start: { at: instant("2026-12-10T23:59:00Z"), timeZone: zone("UTC") },
          end: null,
        },
      ],
    };
    deps.canvas.results = [feed, feed, feed];
    const connection = await connectCanvas(actor, FEED, deps, NOW);
    expect(deps.items.tasks).toHaveLength(1);

    await setCalendarSources(
      actor,
      [{ sourceId: source("feed").id, included: false, defaultLifeAreaId: null }],
      deps,
      NOW,
    );
    await syncConnection(USER_ID, connection.id, deps, instant("2026-12-04T11:00:00Z"));

    expect(deps.items.tasks).toEqual([]);
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.canvas.calls).toHaveLength(2);

    // Re-ticking must fetch without the old etag, or the feed answers not_modified.
    deps.canvas.results = [{ status: "not_modified" }];
    const etagFed = deps.canvas.fetch.bind(deps.canvas);
    vi.spyOn(deps.canvas, "fetch").mockImplementation((url, etag) =>
      etag === null ? Promise.resolve(feed) : etagFed(url, etag),
    );
    await setCalendarSources(
      actor,
      [{ sourceId: source("feed").id, included: true, defaultLifeAreaId: null }],
      deps,
      NOW,
    );
    await syncConnection(USER_ID, connection.id, deps, instant("2026-12-04T12:00:00Z"));

    expect(deps.canvas.fetch).toHaveBeenLastCalledWith(expect.any(URL), null);
    expect(deps.items.tasks).toHaveLength(1);
    expect(deps.events.rows).toHaveLength(1); // seen, so re-ticking doesn't duplicate it
  });

  it("changing a calendar's default area re-applies it to its events whose area wasn't set by the user", async () => {
    await completeGoogleConnect(actor, INPUT, deps, NOW);
    const gym = source("gym-cal");
    const academics = await areaId("academics");
    const fitness = await areaId("fitness");
    const auto = await seedImported(deps, gym, "a", { title: "Lift", lifeAreaId: fitness });
    const keyword = await seedImported(deps, gym, "k", { title: "Lecture", lifeAreaId: fitness });
    const mine = await seedImported(deps, gym, "m", {
      title: "Run",
      lifeAreaId: fitness,
      areaSetByUser: true,
    });
    const other = await seedImported(deps, source("sam@example.com"), "o", {
      title: "Lift",
      lifeAreaId: fitness,
    });
    const area = (id: string) => deps.events.rows.find((e) => e.id === id)?.lifeAreaId;

    await setCalendarSources(
      actor,
      [{ sourceId: gym.id, included: false, defaultLifeAreaId: academics }],
      deps,
      NOW,
    );
    // A Google calendar's events are guessed again: the new default is their primary.
    expect(deps.events.setAreasCalls).toEqual([
      expect.arrayContaining([
        { id: auto, lifeAreaId: academics, alsoLifeAreaId: null, guess: "confident" },
        { id: keyword, lifeAreaId: academics, alsoLifeAreaId: null, guess: "confident" },
      ]),
    ]);
    expect([area(auto), area(keyword), area(mine), area(other)]).toEqual([
      academics,
      academics,
      fitness,
      fitness,
    ]);

    // No default: the title rules decide again.
    await setCalendarSources(
      actor,
      [{ sourceId: gym.id, included: false, defaultLifeAreaId: null }],
      deps,
      NOW,
    );
    expect([area(auto), area(keyword), area(mine)]).toEqual([fitness, academics, fitness]);

    // Unchanged default: nothing re-applied.
    await setCalendarSources(
      actor,
      [{ sourceId: gym.id, included: false, defaultLifeAreaId: null }],
      deps,
      NOW,
    );
    expect(deps.events.setAreasCalls).toHaveLength(2);
  });
});
