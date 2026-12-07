import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAgenda,
  getCalendar,
  getConnectionsView,
} from "@/modules/integrations/application/views";
import type { Actor } from "@/modules/shared/application";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";
import { FakeProfileRepository, newProfile, NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, type FakeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const date = (value: string) => LocalDateSchema.parse(value);

let deps: FakeIntegrationDeps;
beforeEach(async () => {
  deps = makeIntegrationDeps();
  deps.profiles = new FakeProfileRepository(newProfile({ timeZone: zone("America/New_York") }));
});

async function seedGoogle() {
  const connection = await deps.connections.upsert(USER_ID, "google", "sam@example.com", NOW);
  await deps.secrets.put(USER_ID, connection.id, "refresh-1");
  await deps.sources.upsertMany(USER_ID, connection.id, [
    {
      externalId: "on",
      name: "On",
      color: "#111111",
      timeZone: null,
      included: true,
      defaultLifeAreaId: null,
    },
    {
      externalId: "off",
      name: "Off",
      color: null,
      timeZone: null,
      included: false,
      defaultLifeAreaId: null,
    },
  ]);
  for (const source of deps.sources.rows) {
    await deps.sources.update(USER_ID, source.id, { syncToken: "secret-token", etag: "etag" });
    await deps.items.upsertEvents(
      USER_ID,
      source,
      [
        {
          externalId: `ev-${source.externalId}`,
          icalUid: null,
          etag: null,
          timing: {
            kind: "timed",
            start: instant("2026-12-04T15:00:00Z"),
            end: instant("2026-12-04T16:00:00Z"),
            timeZone: zone("America/New_York"),
          },
          title: `Event ${source.externalId}`,
          notes: null,
          location: null,
          busy: true,
          cancelled: false,
        },
      ],
      NOW,
    );
  }
  return connection;
}

describe("getConnectionsView", () => {
  it("returns connections and sources without tokens, etags or secrets", async () => {
    await seedGoogle();

    const view = await getConnectionsView(actor, deps);

    expect(view).toEqual([
      {
        provider: "google",
        status: "active",
        accountLabel: "sam@example.com",
        lastSyncedAt: null,
        lastErrorCode: null,
        sources: [
          expect.objectContaining({ name: "On", color: "#111111", included: true }),
          expect.objectContaining({ name: "Off", included: false }),
        ],
      },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/secret-token|etag|refresh-1/);
  });
});

describe("getAgenda", () => {
  it("reads the profile-zone range and shows only included calendars", async () => {
    await seedGoogle();
    const listRange = vi.spyOn(deps.items, "listRange");

    const agenda = await getAgenda(
      actor,
      { from: date("2026-12-04"), to: date("2026-12-05") },
      deps,
    );

    expect(listRange).toHaveBeenCalledWith(USER_ID, {
      start: "2026-12-04T05:00:00.000Z",
      end: "2026-12-05T05:00:00.000Z",
    });
    expect(agenda.connected).toBe(true);
    expect(agenda.days).toHaveLength(1);
    expect(agenda.days[0]?.items.map((i) => i.title)).toEqual(["Event on"]);
  });

  it("is not connected without connections", async () => {
    const agenda = await getAgenda(
      actor,
      { from: date("2026-12-04"), to: date("2026-12-06") },
      deps,
    );
    expect(agenda).toEqual({
      connected: false,
      days: [
        { date: "2026-12-04", items: [] },
        { date: "2026-12-05", items: [] },
      ],
    });
  });
});

describe("getCalendar", () => {
  const inWindow = instant("2026-12-04T12:00:00Z");

  it("returns empty days for the range with no connections", async () => {
    const view = await getCalendar(
      actor,
      { from: date("2026-12-04"), to: date("2026-12-06") },
      inWindow,
      deps,
    );
    const empty = { allDay: [], timed: [], due: [] };
    expect(view).toEqual({
      days: [
        { date: "2026-12-04", ...empty },
        { date: "2026-12-05", ...empty },
      ],
      areas: [],
      googleConnected: false,
      canvasConnected: false,
      windowNotes: { before: null, after: null },
    });
  });

  it("says when Canvas is connected, for the Due list", async () => {
    await deps.connections.upsert(USER_ID, "canvas", "Canvas", NOW);
    const view = await getCalendar(
      actor,
      { from: date("2026-12-04"), to: date("2026-12-05") },
      inWindow,
      deps,
    );
    expect(view.canvasConnected).toBe(true);
    expect(view.googleConnected).toBe(false);
  });

  it("reads the profile-zone range; only included calendars", async () => {
    await seedGoogle();
    const listRange = vi.spyOn(deps.items, "listRange");

    const view = await getCalendar(
      actor,
      { from: date("2026-12-04"), to: date("2026-12-05") },
      inWindow,
      deps,
    );

    expect(listRange).toHaveBeenCalledWith(USER_ID, {
      start: "2026-12-04T05:00:00.000Z",
      end: "2026-12-05T05:00:00.000Z",
    });
    expect(view.googleConnected).toBe(true);
    expect(view.days[0]?.timed.map((i) => [i.title, i.sourceName])).toEqual([["Event on", "On"]]);
  });

  it("window notes appear only when Google is connected", async () => {
    const farAhead = { from: date("2027-09-06"), to: date("2027-09-13") };
    const before = await getCalendar(actor, farAhead, inWindow, deps);
    expect(before.windowNotes).toEqual({ before: null, after: null });

    await seedGoogle();
    const after = await getCalendar(actor, farAhead, inWindow, deps);
    expect(after.windowNotes).toEqual({ before: null, after: "2027-06-04" });
  });
});
