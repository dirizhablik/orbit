import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCalendar, getConnectionsView } from "@/modules/integrations/application/views";
import type { Actor } from "@/modules/shared/application";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";
import { FakeProfileRepository, newProfile, NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeIntegrationDeps } from "./integrations-fakes";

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
    await seedImported(deps, source, `ev-${source.externalId}`, {
      timing: {
        kind: "timed",
        start: instant("2026-12-04T15:00:00Z"),
        end: instant("2026-12-04T16:00:00Z"),
        timeZone: zone("America/New_York"),
      },
      title: `Event ${source.externalId}`,
    });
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

  it("getCalendar expands with the profile zone and returns origin for imported events", async () => {
    await seedGoogle();
    const listRange = vi.spyOn(deps.events, "listRange");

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
    expect(view.days[0]?.timed.map((i) => [i.title, i.origin, i.sourceColor])).toEqual([
      ["Event on", { provider: "google", calendarName: "On" }, "#111111"],
      ["Event off", { provider: "google", calendarName: "Off" }, null],
    ]);
  });

  it("expands a weekly series in the profile zone, keeping wall time across fall-back", async () => {
    await seedGoogle();
    const [on] = deps.sources.rows;
    // Thursdays 09:00 New York (EDT, 13:00Z) from 2026-10-29; DST ends 2026-11-01.
    await seedImported(deps, on!, "series", {
      timing: {
        kind: "timed",
        start: instant("2026-10-29T13:00:00Z"),
        end: instant("2026-10-29T14:00:00Z"),
        timeZone: zone("America/New_York"),
      },
      title: "Lecture",
      rule: { freq: "weekly", interval: 1, days: ["TH"], weekStart: "MO", end: { kind: "never" } },
    });
    const view = await getCalendar(
      actor,
      { from: date("2026-11-02"), to: date("2026-11-06") },
      inWindow,
      deps,
    );
    const hit = view.days.flatMap((d) => d.timed).find((i) => i.title === "Lecture");
    expect(hit?.key).toBe("event:" + deps.events.rows.at(-1)!.id + ":2026-11-05T14:00:00Z");
    expect(hit?.timing).toMatchObject({ start: "2026-11-05T14:00:00Z" }); // 09:00 EST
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
