import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEvent,
  deleteEvent,
  undoEdit,
  updateEvent,
  type GuessingEditDeps,
} from "@/modules/events/application";
import { occurrences } from "@/modules/events/domain";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  LocalDateSchema,
  TaskIdSchema,
  type EventId,
  type UserId,
} from "@/modules/shared/domain";
import { BOB, instant, makeArea, makeSource, zone } from "../fixtures";
import { FakeLifeAreaRepository, FakeProfileRepository, newProfile, NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeEventRepository } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const SERIES = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" as EventId;
const ONE_OFF = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e" as EventId;
const EXCEPTION = "2c3d4e5f-6a7b-4c8d-8e9f-1a2b3c4d5e6f" as EventId;
const AREA = makeArea().id;
const ARCHIVED = makeArea({
  id: "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f" as typeof AREA,
  name: "Old",
  archivedAt: NOW,
});
const BOBS_AREA = makeArea({
  id: "8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a" as typeof AREA,
  ownerId: BOB,
});
const NY = zone("America/New_York");
const CHICAGO = zone("America/Chicago");
// First Monday after the fall-back of 2026-11-01: 9:00 New York is 14:00Z (13:00Z before).
const NOV_2 = "2026-11-02T14:00:00Z";

type Row = StoredEvent & { ownerId: UserId };
const base = {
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
  createdAt: NOW,
  updatedAt: NOW,
};

const series = (overrides: Partial<Row> = {}): Row => ({
  ...base,
  id: SERIES,
  ownerId: USER_ID,
  title: "Standup",
  notes: "Agenda",
  location: "Room 1",
  meetingLink: "https://meet.example.com/standup",
  busy: false,
  lifeAreaId: AREA,
  alsoLifeAreaIds: [],
  areaGuess: null,
  areaSetByUser: true,
  taskId: null,
  timing: {
    kind: "timed",
    start: instant("2026-10-05T13:00:00Z"),
    end: instant("2026-10-05T13:30:00Z"),
    timeZone: NY,
  },
  rule: { freq: "weekly", interval: 1, days: ["MO"], weekStart: "MO", end: { kind: "never" } },
  ...overrides,
});

const oneOff = (overrides: Partial<Row> = {}): Row => ({
  ...base,
  id: ONE_OFF,
  ownerId: USER_ID,
  title: "Lunch",
  timing: {
    kind: "timed",
    start: instant("2026-12-08T17:00:00Z"),
    end: instant("2026-12-08T18:00:00Z"),
    timeZone: NY,
  },
  ...overrides,
});

const occurrence = (originalStart: string = NOV_2) => ({
  kind: "occurrence",
  seriesId: SERIES,
  originalStart,
});
const byId = (id: string) => ({ kind: "event", id });

// Undo restores every stored value; updatedAt moves on, as in the database.
const stored = (rows: Row[]) =>
  rows.map(({ updatedAt: _u, ...rest }) => rest).sort((a, b) => a.id.localeCompare(b.id));

let integration: ReturnType<typeof makeIntegrationDeps>;
let events: FakeEventRepository;
let deps: GuessingEditDeps;
beforeEach(() => {
  integration = makeIntegrationDeps();
  events = integration.events;
  const areas = new FakeLifeAreaRepository();
  areas.rows = [makeArea(), ARCHIVED, BOBS_AREA];
  const { embedder, examples, people, sources, warn } = integration;
  deps = {
    events,
    profiles: new FakeProfileRepository(newProfile({ timeZone: CHICAGO })),
    areas,
    embedder,
    examples,
    people,
    sources,
    warn,
  };
});

async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

describe("authorization", () => {
  it("refuses a signed-out caller", async () => {
    events.rows = [oneOff()];
    const input = { target: byId(ONE_OFF), patch: { title: "X" } };
    await expectCode(updateEvent(null, input, deps), "unauthenticated");
    await expectCode(deleteEvent(null, { target: byId(ONE_OFF) }, deps), "unauthenticated");
    await expectCode(createEvent(null, {}, deps), "unauthenticated");
    await expectCode(undoEdit(null, { kind: "delete", eventId: ONE_OFF }, deps), "unauthenticated");
  });

  it("treats another user's event, series or undo target as missing", async () => {
    events.rows = [oneOff({ ownerId: BOB }), series({ ownerId: BOB })];
    const before = structuredClone(events.rows);
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { title: "Mine" } }, deps),
      "not_found",
    );
    await expectCode(deleteEvent(actor, { target: byId(ONE_OFF) }, deps), "not_found");
    await expectCode(
      updateEvent(actor, { target: occurrence(), patch: { title: "Mine" } }, deps),
      "not_found",
    );
    await expectCode(deleteEvent(actor, { target: occurrence() }, deps), "not_found");
    await expectCode(undoEdit(actor, { kind: "delete", eventId: ONE_OFF }, deps), "not_found");
    await expectCode(
      undoEdit(actor, { kind: "patch", eventId: ONE_OFF, fields: { title: "Mine" } }, deps),
      "not_found",
    );
    expect(events.rows).toEqual(before);
  });
});

describe("updateEvent", () => {
  it("updates a one-off's title (its areas guessed again); undo restores the title and areas", async () => {
    events.rows = [oneOff({ notes: "keep" })];
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { title: " Dinner " } },
      deps,
    );
    expect(events.rows[0]).toMatchObject({ title: "Dinner", notes: "keep", areaGuess: "none" });
    expect(undo).toEqual({
      kind: "patch",
      eventId: ONE_OFF,
      fields: { title: "Lunch", lifeAreaId: null, alsoLifeAreaIds: [], areaGuess: null },
    });

    await undoEdit(actor, undo, deps);
    expect(events.rows[0]).toMatchObject({ title: "Lunch", notes: "keep" });
  });

  it("refuses an empty title", async () => {
    events.rows = [oneOff()];
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { title: "  " } }, deps),
      "validation_failed",
    );
    expect(events.rows[0]!.title).toBe("Lunch");
  });

  it("refuses making a task's block all-day: a task's block is timed", async () => {
    const taskId = TaskIdSchema.parse("3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a");
    events.rows = [oneOff({ taskId })];
    const allDay = { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" };
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { timing: allDay } }, deps),
      "validation_failed",
    );
    expect(events.rows[0]!.timing).toEqual(oneOff().timing);
  });

  it("refuses to edit a series row (series edits are 3d)", async () => {
    events.rows = [series()];
    await expectCode(
      updateEvent(actor, { target: byId(SERIES), patch: { title: "All" } }, deps),
      "validation_failed",
    );
  });

  it("keeps a timed event's zone, and takes the profile zone when all-day becomes timed", async () => {
    events.rows = [oneOff()];
    const timed = {
      kind: "timed",
      start: "2026-12-09T17:00:00Z",
      end: "2026-12-09T18:00:00Z",
    };
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { timing: timed } },
      deps,
    );
    expect(events.rows[0]!.timing).toEqual({ ...timed, timeZone: NY });
    expect(undo).toEqual({
      kind: "patch",
      eventId: ONE_OFF,
      fields: { timing: oneOff().timing },
    });

    events.rows = [
      oneOff({
        timing: { kind: "all_day", startDate: "2026-12-09", endDate: "2026-12-10" } as never,
      }),
    ];
    await updateEvent(actor, { target: byId(ONE_OFF), patch: { timing: timed } }, deps);
    expect(events.rows[0]!.timing).toEqual({ ...timed, timeZone: CHICAGO });
  });

  it("an area edit is the user's: it drops the guess and the also area, and undo puts them back", async () => {
    events.rows = [
      oneOff({ lifeAreaId: ARCHIVED.id, alsoLifeAreaIds: [AREA], areaGuess: "unsure" }),
    ];
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { lifeAreaId: AREA } },
      deps,
    );
    expect(events.rows[0]).toMatchObject({
      lifeAreaId: AREA,
      alsoLifeAreaIds: [],
      areaGuess: null,
      areaSetByUser: true,
    });
    expect(undo).toEqual({
      kind: "patch",
      eventId: ONE_OFF,
      fields: {
        lifeAreaId: ARCHIVED.id,
        alsoLifeAreaIds: [AREA],
        areaGuess: "unsure",
        areaSetByUser: false,
      },
    });
  });

  it.each([
    ["another user's", BOBS_AREA.id],
    ["an archived", ARCHIVED.id],
  ])("refuses %s area", async (_label, lifeAreaId) => {
    events.rows = [oneOff()];
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { lifeAreaId } }, deps),
      "validation_failed",
    );
    expect(events.rows[0]!.lifeAreaId).toBeNull();
  });

  it("edits one occurrence after the DST change as a new exception", async () => {
    events.rows = [series()];
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(), patch: { title: "Retro" } },
      deps,
    );
    const exceptions = events.rows.filter((e) => e.recurringEventId === SERIES);
    expect(exceptions).toHaveLength(1);
    const { id, ...rest } = exceptions[0]!;
    expect(rest).toMatchObject({
      ownerId: USER_ID,
      title: "Retro",
      notes: "Agenda",
      location: "Room 1",
      meetingLink: "https://meet.example.com/standup",
      busy: false,
      lifeAreaId: AREA,
      areaSetByUser: true,
      taskId: null,
      rule: null,
      cancelled: false,
      originalStart: NOV_2,
      timing: {
        kind: "timed",
        start: NOV_2,
        end: "2026-11-02T14:30:00Z",
        timeZone: NY,
      },
    });
    expect(undo).toEqual({ kind: "delete", eventId: id });

    // A second edit updates the same row.
    const second = await updateEvent(actor, { target: occurrence(), patch: { notes: "" } }, deps);
    expect(events.rows.filter((e) => e.recurringEventId === SERIES)).toHaveLength(1);
    expect(events.rows.find((e) => e.id === id)).toMatchObject({ title: "Retro", notes: null });
    expect(second.undo).toEqual({ kind: "patch", eventId: id, fields: { notes: "Agenda" } });

    await undoEdit(actor, undo, deps);
    expect(events.rows.map((e) => e.id)).toEqual([SERIES]);
  });

  it.each([
    ["a start the series never generates", "2026-11-02T15:00:00Z"],
    ["the pre-DST time on a post-DST date", "2026-11-02T13:00:00Z"],
    ["an all-day date on a timed series", "2026-11-02"],
  ])("refuses %s, writing nothing", async (_label, originalStart) => {
    events.rows = [series()];
    await expectCode(
      updateEvent(actor, { target: occurrence(originalStart), patch: { title: "X" } }, deps),
      "validation_failed",
    );
    await expectCode(
      deleteEvent(actor, { target: occurrence(originalStart) }, deps),
      "validation_failed",
    );
    expect(events.rows).toEqual([series()]);
  });

  it("refuses an occurrence of a one-off", async () => {
    events.rows = [oneOff({ id: SERIES })];
    await expectCode(
      updateEvent(
        actor,
        { target: occurrence("2026-12-08T17:00:00Z"), patch: { title: "X" } },
        deps,
      ),
      "validation_failed",
    );
  });

  it("refuses all-day timing on an occurrence or an exception", async () => {
    const allDay = { kind: "all_day", startDate: "2026-11-02", endDate: "2026-11-03" };
    events.rows = [series()];
    await expectCode(
      updateEvent(actor, { target: occurrence(), patch: { timing: allDay } }, deps),
      "validation_failed",
    );
    expect(events.rows).toHaveLength(1);

    events.rows = [
      series(),
      oneOff({ id: EXCEPTION, recurringEventId: SERIES, originalStart: instant(NOV_2) }),
    ];
    await expectCode(
      updateEvent(actor, { target: byId(EXCEPTION), patch: { timing: allDay } }, deps),
      "validation_failed",
    );
  });

  it("validates an all-day series' dates in the profile zone", async () => {
    events.rows = [
      series({
        timing: { kind: "all_day", startDate: "2026-10-05", endDate: "2026-10-06" } as never,
      }),
    ];
    await updateEvent(actor, { target: occurrence("2026-11-02"), patch: { title: "Off" } }, deps);
    expect(events.rows.find((e) => e.originalStart === "2026-11-02")).toMatchObject({
      title: "Off",
      timing: { kind: "all_day", startDate: "2026-11-02", endDate: "2026-11-03" },
    });
    await expectCode(
      updateEvent(actor, { target: occurrence("2026-11-03"), patch: { title: "X" } }, deps),
      "validation_failed",
    );
    await expectCode(
      updateEvent(actor, { target: occurrence(NOV_2), patch: { title: "X" } }, deps),
      "validation_failed",
    );
  });
});

describe("createEvent", () => {
  const input = {
    title: "Gym",
    timing: { kind: "timed", start: "2026-12-08T15:00:00Z", end: "2026-12-08T16:00:00Z" },
    lifeAreaId: null,
    location: "",
    meetingLink: "",
    notes: "",
    busy: true,
  };

  it("stores a one-off in the profile zone; undo deletes it", async () => {
    const { id, undo } = await createEvent(actor, input, deps);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      id,
      ownerId: USER_ID,
      title: "Gym",
      timing: { ...input.timing, timeZone: CHICAGO },
      location: null,
      meetingLink: null,
      notes: null,
      areaSetByUser: false,
      taskId: null,
      rule: null,
      recurringEventId: null,
      originalStart: null,
      cancelled: false,
    });
    expect(undo).toEqual({ kind: "delete", eventId: id });

    await undoEdit(actor, undo, deps);
    expect(events.rows).toEqual([]);
  });

  it("marks a named area as set by the user", async () => {
    await createEvent(actor, { ...input, lifeAreaId: AREA }, deps);
    expect(events.rows[0]).toMatchObject({ lifeAreaId: AREA, areaSetByUser: true });
  });

  it.each([
    ["a script link", { meetingLink: "javascript:x" }],
    ["another user's area", { lifeAreaId: BOBS_AREA.id }],
    ["an archived area", { lifeAreaId: ARCHIVED.id }],
  ])("refuses %s", async (_label, extra) => {
    await expectCode(createEvent(actor, { ...input, ...extra }, deps), "validation_failed");
    expect(events.rows).toEqual([]);
  });

  it("refuses a taskId from the client", async () => {
    const taskId = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
    await expectCode(createEvent(actor, { ...input, taskId }, deps), "validation_failed");
    expect(events.rows).toEqual([]);
  });
});

describe("deleteEvent", () => {
  it("removes an imported one-off; undo restores it with its id and import link", async () => {
    const source = makeSource({ externalId: "feed" });
    const id = await seedImported(integration, source, "ext-1");
    const stored = structuredClone(events.rows[0]!);

    const { undo } = await deleteEvent(actor, { target: byId(id) }, deps);
    expect(events.rows).toEqual([]);
    expect(integration.imports.rows[0]!.eventId).toBeNull();
    expect(undo).toMatchObject({ kind: "restore", event: { id, title: "Lecture" } });
    const importId = (undo as { importId: string | null }).importId;
    expect(importId).not.toBeNull();

    await undoEdit(actor, undo, deps);
    expect(events.restored).toEqual([importId]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({ ...stored, updatedAt: expect.any(String) });
    expect(integration.imports.rows[0]!.eventId).toBe(id);
  });

  it("keeps a task's link through delete and Undo", async () => {
    const taskId = TaskIdSchema.parse("9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d");
    events.rows = [oneOff({ taskId })];
    const { undo } = await deleteEvent(actor, { target: byId(ONE_OFF) }, deps);
    expect(undo).toMatchObject({ kind: "restore", event: { taskId } });
    await undoEdit(actor, undo, deps);
    expect(events.rows[0]).toMatchObject({ id: ONE_OFF, taskId });
  });

  it("cancels an exception instead of deleting it; undo un-cancels", async () => {
    events.rows = [
      series(),
      oneOff({ id: EXCEPTION, recurringEventId: SERIES, originalStart: instant(NOV_2) }),
    ];
    const { undo } = await deleteEvent(actor, { target: byId(EXCEPTION) }, deps);
    expect(events.rows.find((e) => e.id === EXCEPTION)).toMatchObject({ cancelled: true });
    expect(undo).toEqual({ kind: "patch", eventId: EXCEPTION, fields: { cancelled: false } });

    await undoEdit(actor, undo, deps);
    expect(events.rows.find((e) => e.id === EXCEPTION)).toMatchObject({ cancelled: false });
  });

  it("cancels an existing exception when its occurrence is deleted", async () => {
    events.rows = [
      series(),
      oneOff({ id: EXCEPTION, recurringEventId: SERIES, originalStart: instant(NOV_2) }),
    ];
    await deleteEvent(actor, { target: occurrence() }, deps);
    expect(events.rows).toHaveLength(2);
    expect(events.rows.find((e) => e.id === EXCEPTION)).toMatchObject({ cancelled: true });
  });

  it("deletes one occurrence as a cancelled exception; undo removes it", async () => {
    events.rows = [series()];
    const { undo } = await deleteEvent(actor, { target: occurrence() }, deps);
    const exceptions = events.rows.filter((e) => e.recurringEventId === SERIES);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0]).toMatchObject({ cancelled: true, originalStart: NOV_2 });
    expect(undo).toEqual({ kind: "delete", eventId: exceptions[0]!.id });

    await undoEdit(actor, undo, deps);
    expect(events.rows).toEqual([series()]);
  });
});

describe("undoEdit", () => {
  it("never deletes a series row", async () => {
    events.rows = [series()];
    await expectCode(
      undoEdit(actor, { kind: "delete", eventId: SERIES }, deps),
      "validation_failed",
    );
    expect(events.rows).toEqual([series()]);
  });

  it("never patches a series row", async () => {
    events.rows = [series()];
    await expectCode(
      undoEdit(actor, { kind: "patch", eventId: SERIES, fields: { title: "Changed" } }, deps),
      "validation_failed",
    );
    expect(events.rows).toEqual([series()]);
  });

  it("refuses a malformed undo", async () => {
    await expectCode(
      undoEdit(actor, { kind: "patch", eventId: ONE_OFF, fields: {} }, deps),
      "validation_failed",
    );
  });

  it("restores as the actor, whatever the input says", async () => {
    const { createdAt, ...event } = oneOff();
    const {
      ownerId: _o,
      rule: _r,
      recurringEventId: _e,
      originalStart: _s,
      updatedAt: _u,
      ...rest
    } = { ...event, createdAt };
    await undoEdit(actor, { kind: "restore", event: rest, importId: null }, deps);
    expect(events.rows[0]!.ownerId).toBe(USER_ID);
    await expectCode(
      undoEdit(actor, { kind: "restore", event: { ...rest, ownerId: BOB }, importId: null }, deps),
      "validation_failed",
    );
  });
});

describe("scopes", () => {
  const OCT_12 = "2026-10-12T13:00:00Z";
  const retro = () =>
    oneOff({
      id: EXCEPTION,
      title: "Retro",
      recurringEventId: SERIES,
      originalStart: instant(NOV_2),
      timing: {
        kind: "timed",
        start: instant(NOV_2),
        end: instant("2026-11-02T14:30:00Z"),
        timeZone: NY,
      },
    });
  const edited = (row: Row | undefined) => Date.parse(row!.updatedAt) > Date.parse(row!.createdAt);

  it("scope this keeps 3c's exception path", async () => {
    events.rows = [series()];
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(), patch: { title: "Retro" }, scope: "this" },
      deps,
    );
    expect(undo).toMatchObject({ kind: "delete" });
    expect(events.rows.find((e) => e.id === SERIES)!.title).toBe("Standup");
  });

  it("scope all on an occurrence plans, applies and returns a series Undo", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    // 10:00 New York on Oct 12 (EDT).
    const timing = { kind: "timed", start: "2026-10-12T14:00:00Z", end: "2026-10-12T14:30:00Z" };
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(OCT_12), patch: { title: "Sync", timing }, scope: "all" },
      deps,
    );
    const seriesRow = events.rows.find((e) => e.id === SERIES);
    expect(seriesRow).toMatchObject({
      title: "Sync",
      timing: { start: "2026-10-05T14:00:00Z", end: "2026-10-05T14:30:00Z", timeZone: NY },
    });
    expect(edited(seriesRow)).toBe(true);
    // The unmoved exception takes the new time (10:00 EST) and is re-keyed to it.
    expect(events.rows.find((e) => e.id === EXCEPTION)).toMatchObject({
      title: "Sync",
      originalStart: "2026-11-02T15:00:00Z",
      timing: { start: "2026-11-02T15:00:00Z", end: "2026-11-02T15:30:00Z" },
    });
    expect(undo.kind).toBe("series");

    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("scope all on an exception target finds its series", async () => {
    events.rows = [series(), retro()];
    await updateEvent(
      actor,
      { target: byId(EXCEPTION), patch: { title: "Sync" }, scope: "all" },
      deps,
    );
    expect(events.rows.map((e) => [e.id, e.title])).toEqual([
      [SERIES, "Sync"],
      [EXCEPTION, "Sync"],
    ]);
    // A title-only edit moves nothing.
    expect(events.rows.map((e) => e.timing)).toEqual([series().timing, retro().timing]);
  });

  it("following on the first occurrence is saved as all", async () => {
    events.rows = [series()];
    await updateEvent(
      actor,
      { target: occurrence("2026-10-05T13:00:00Z"), patch: { title: "Sync" }, scope: "following" },
      deps,
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({ title: "Sync", rule: series().rule });
  });

  it("following past the first occurrence splits the series; undo joins it back", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(OCT_12), patch: { title: "Sync" }, scope: "following" },
      deps,
    );
    expect(events.rows.find((e) => e.id === SERIES)).toMatchObject({
      title: "Standup",
      rule: { end: { kind: "until" } },
    });
    const next = events.rows.find((e) => e.rule !== null && e.id !== SERIES);
    expect(next).toMatchObject({ title: "Sync", timing: { start: "2026-10-12T13:00:00Z" } });
    expect(edited(next)).toBe(true);

    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  describe("renaming a series Orbit sorted", () => {
    const unsorted = { lifeAreaId: null, areaGuess: "none" as const, areaSetByUser: false };
    const areasOf = (id: EventId | undefined) => {
      const e = events.rows.find((r) => r.id === id)!;
      return [e.title, e.lifeAreaId, e.areaGuess];
    };
    beforeEach(async () => {
      const example = { title: "sync", lifeAreaId: AREA, alsoLifeAreaIds: [], vector: [] };
      await integration.examples.upsert(USER_ID, example);
      events.rows = [series(unsorted), { ...retro(), ...unsorted }];
    });

    it("all: the series is guessed again, exceptions keep their areas, undo restores both", async () => {
      const before = stored(events.rows);
      const { undo } = await updateEvent(
        actor,
        { target: occurrence(OCT_12), patch: { title: "Sync" }, scope: "all" },
        deps,
      );
      expect(areasOf(SERIES)).toEqual(["Sync", AREA, "confident"]);
      expect(areasOf(EXCEPTION)).toEqual(["Sync", null, "none"]);

      await undoEdit(actor, undo, deps);
      expect(stored(events.rows)).toEqual(before);
    });

    it("following: the new series is guessed; the old one keeps its title and guess", async () => {
      await updateEvent(
        actor,
        { target: occurrence(OCT_12), patch: { title: "Sync" }, scope: "following" },
        deps,
      );
      const next = events.rows.find((e) => e.rule !== null && e.id !== SERIES);
      expect(areasOf(next?.id)).toEqual(["Sync", AREA, "confident"]);
      expect(areasOf(SERIES)).toEqual(["Standup", null, "none"]);
    });

    it("a series whose area the user set keeps it", async () => {
      events.rows = [series(), retro()];
      await updateEvent(
        actor,
        { target: occurrence(OCT_12), patch: { title: "Sync" }, scope: "all" },
        deps,
      );
      expect(areasOf(SERIES)).toEqual(["Sync", AREA, null]);
    });
  });

  it("a timing kind change with scope this is refused; with all it saves", async () => {
    const allDay = { kind: "all_day", startDate: "2026-11-02", endDate: "2026-11-03" };
    events.rows = [series(), retro()];
    await expectCode(
      updateEvent(actor, { target: occurrence(), patch: { timing: allDay }, scope: "this" }, deps),
      "validation_failed",
    );
    expect(events.rows).toEqual([series(), retro()]);

    await updateEvent(
      actor,
      { target: occurrence(), patch: { timing: allDay }, scope: "all" },
      deps,
    );
    expect(events.rows.map((e) => [e.id, e.timing.kind])).toEqual([[SERIES, "all_day"]]);
  });

  it("scope on a one-off is ignored", async () => {
    events.rows = [oneOff()];
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { title: "Dinner" }, scope: "all" },
      deps,
    );
    expect(undo).toMatchObject({ kind: "patch", eventId: ONE_OFF, fields: { title: "Lunch" } });
    const deleted = await deleteEvent(actor, { target: byId(ONE_OFF), scope: "following" }, deps);
    expect(deleted.undo.kind).toBe("restore");
  });

  it.each(["following", "all"])("a forged originalStart is refused (%s)", async (scope) => {
    events.rows = [series()];
    const forged = occurrence("2026-11-02T15:00:00Z");
    await expectCode(
      updateEvent(actor, { target: forged, patch: { title: "X" }, scope }, deps),
      "validation_failed",
    );
    await expectCode(deleteEvent(actor, { target: forged, scope }, deps), "validation_failed");
    expect(events.rows).toEqual([series()]);
  });

  it("treats another user's series as missing", async () => {
    events.rows = [series({ ownerId: BOB })];
    await expectCode(
      updateEvent(actor, { target: occurrence(), patch: { title: "X" }, scope: "all" }, deps),
      "not_found",
    );
    await expectCode(deleteEvent(actor, { target: occurrence(), scope: "all" }, deps), "not_found");
    expect(events.rows).toEqual([series({ ownerId: BOB })]);
  });

  it("deletes all events of an imported series; undo restores rows and import links", async () => {
    const source = makeSource({ externalId: "feed" });
    const id = await seedImported(integration, source, "ext-s", {
      timing: series().timing,
      rule: series().rule,
    });
    events.rows.push(retro());
    events.rows[1]!.recurringEventId = id;
    const before = stored(events.rows);

    const { undo } = await deleteEvent(
      actor,
      { target: { kind: "occurrence", seriesId: id, originalStart: OCT_12 }, scope: "all" },
      deps,
    );
    expect(events.rows).toEqual([]);
    expect(integration.imports.rows[0]!.eventId).toBeNull();

    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
    expect(integration.imports.rows[0]!.eventId).toBe(id);
  });

  it("deletes this and following: the series ends, later exceptions go", async () => {
    events.rows = [series(), retro()];
    await deleteEvent(actor, { target: occurrence(OCT_12), scope: "following" }, deps);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]!.rule).toMatchObject({ end: { kind: "until" } });
  });

  it("a series Undo naming another user's row is refused before any write", async () => {
    events.rows = [series(), oneOff({ ownerId: BOB })];
    const before = structuredClone(events.rows);
    const rename = { op: "update", id: SERIES, fields: { title: "X" } };
    const apply = vi.spyOn(events, "applySeriesWrites");
    for (const foreign of [
      { op: "delete", id: ONE_OFF },
      { op: "update", id: ONE_OFF, fields: { title: "Mine" } },
    ]) {
      await expectCode(
        undoEdit(actor, { kind: "series", writes: [rename, foreign] }, deps),
        "not_found",
      );
    }
    expect(apply).not.toHaveBeenCalled();
    expect(events.rows).toEqual(before);
  });
});

describe("repeats", () => {
  const OCT_5 = "2026-10-05T13:00:00Z";
  const OCT_12 = "2026-10-12T13:00:00Z";
  const weeklyOn = (...days: string[]) => ({
    freq: "weekly",
    interval: 1,
    days,
    weekStart: "MO",
    end: { kind: "never" },
  });
  const retro = () =>
    oneOff({
      id: EXCEPTION,
      title: "Retro",
      recurringEventId: SERIES,
      originalStart: instant(NOV_2),
      timing: {
        kind: "timed",
        start: instant(NOV_2),
        end: instant("2026-11-02T14:30:00Z"),
        timeZone: NY,
      },
    });
  const create = {
    title: "Gym",
    // Tuesday 9:00 Chicago.
    timing: { kind: "timed", start: "2026-12-08T15:00:00Z", end: "2026-12-08T16:00:00Z" },
    lifeAreaId: null,
    location: "",
    meetingLink: "",
    notes: "",
    busy: true,
  };

  it("a one-off made weekly gets the rule; Undo makes it a one-off again", async () => {
    events.rows = [oneOff()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { rule: weeklyOn("TU") } },
      deps,
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({ rule: weeklyOn("TU"), timing: oneOff().timing });
    expect(undo).toEqual({
      kind: "series",
      writes: [{ op: "update", id: ONE_OFF, fields: { rule: null } }],
    });

    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("a Tuesday one-off made Mon/Wed moves to Wednesday", async () => {
    events.rows = [oneOff()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { title: "Class", rule: weeklyOn("MO", "WE") } },
      deps,
    );
    expect(events.rows).toEqual([
      expect.objectContaining({
        title: "Class",
        rule: weeklyOn("MO", "WE"),
        timing: {
          kind: "timed",
          start: "2026-12-09T17:00:00Z",
          end: "2026-12-09T18:00:00Z",
          timeZone: NY,
        },
      }),
    ]);
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);

    await createEvent(actor, { ...create, rule: weeklyOn("MO", "WE") }, deps);
    expect(events.rows.find((e) => e.title === "Gym")!.timing).toEqual({
      kind: "timed",
      start: "2026-12-09T15:00:00Z",
      end: "2026-12-09T16:00:00Z",
      timeZone: CHICAGO,
    });
  });

  it("Ends On a date is the end of that date in the event's zone", async () => {
    deps.profiles = new FakeProfileRepository(newProfile({ timeZone: zone("Europe/London") }));
    // 22:00 New York on Tuesday Dec 8 is 03:00Z on Dec 9: past the end of Dec 16 in London.
    const timing = {
      kind: "timed" as const,
      start: instant("2026-12-09T03:00:00Z"),
      end: instant("2026-12-09T04:00:00Z"),
      timeZone: NY,
    };
    events.rows = [oneOff({ timing })];
    const rule = { freq: "daily", interval: 1, end: { kind: "until", until: "2026-12-16" } };
    await updateEvent(actor, { target: byId(ONE_OFF), patch: { rule } }, deps);

    const row = events.rows[0]!;
    const end = row.rule!.end;
    expect(end.kind === "until" && Date.parse(end.until)).toBe(
      Date.parse("2026-12-17T04:59:59.000Z"),
    );
    const range = { start: instant("2026-12-15T12:00:00Z"), end: instant("2026-12-20T00:00:00Z") };
    const dates = occurrences({ timing: row.timing, rule: row.rule! }, range, NY).map(
      (o) => o.originalStart,
    );
    expect(dates).toEqual(["2026-12-16T03:00:00Z", "2026-12-17T03:00:00Z"]);
  });

  describe("an end before the start ends the series on its start's date", () => {
    const wide = { start: instant("2026-10-01T00:00:00Z"), end: instant("2027-01-01T00:00:00Z") };
    const shown = (row: Row) =>
      occurrences({ timing: row.timing, rule: row.rule! }, wide, NY).map((o) => o.originalStart);
    const until = (date: string) => ({ kind: "until", until: date });

    it("a Tuesday one-off made Mon/Wed until that Tuesday keeps its Wednesday", async () => {
      events.rows = [oneOff()];
      const rule = { ...weeklyOn("MO", "WE"), end: until("2026-12-08") };
      await updateEvent(actor, { target: byId(ONE_OFF), patch: { rule } }, deps);
      // The end of Wednesday Dec 9 in New York.
      expect(events.rows[0]!.rule!.end).toEqual(until("2026-12-10T04:59:59Z"));
      expect(shown(events.rows[0]!)).toEqual(["2026-12-09T17:00:00Z"]);

      const { id } = await createEvent(actor, { ...create, rule }, deps);
      const made = events.rows.find((e) => e.id === id)!;
      expect(made.rule!.end).toEqual(until("2026-12-10T05:59:59Z")); // Chicago
      expect(shown(made)).toEqual(["2026-12-09T15:00:00Z"]);
    });

    it("a London event seen from New York ends on the date the card showed", async () => {
      deps.profiles = new FakeProfileRepository(newProfile({ timeZone: NY }));
      // Wednesday 02:00 in London is Tuesday 21:00 in New York: the card shows Tuesday.
      const timing = {
        kind: "timed" as const,
        start: instant("2026-12-09T02:00:00Z"),
        end: instant("2026-12-09T03:00:00Z"),
        timeZone: zone("Europe/London"),
      };
      events.rows = [oneOff({ timing })];
      const rule = { ...weeklyOn("WE"), end: until("2026-12-08") };
      await updateEvent(actor, { target: byId(ONE_OFF), patch: { rule } }, deps);
      expect(events.rows[0]!.rule!.end).toEqual(until("2026-12-09T23:59:59Z"));
      expect(shown(events.rows[0]!)).toEqual(["2026-12-09T02:00:00Z"]);
    });

    it("All events with an end before the series' start", async () => {
      events.rows = [series()];
      const rule = { ...weeklyOn("MO"), end: until("2026-10-01") };
      await updateEvent(actor, { target: occurrence(OCT_12), patch: { rule }, scope: "all" }, deps);
      expect(events.rows[0]!.rule!.end).toEqual(until("2026-10-06T03:59:59Z"));
      expect(shown(events.rows[0]!)).toEqual([OCT_5]);
    });
  });

  it("an all-day rule's end must be a date", async () => {
    const day = {
      kind: "all_day" as const,
      startDate: LocalDateSchema.parse("2026-12-08"),
      endDate: LocalDateSchema.parse("2026-12-09"),
    };
    events.rows = [oneOff({ timing: day })];
    const before = stored(events.rows);
    const rule = { ...weeklyOn("TU"), end: { kind: "until", until: "2027-01-01T04:59:59Z" } };
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { rule } }, deps),
      "validation_failed",
    );
    await expectCode(
      createEvent(actor, { ...create, timing: day, rule }, deps),
      "validation_failed",
    );
    expect(stored(events.rows)).toEqual(before);
  });

  it("Does not repeat on an occurrence stops the series; Undo brings it back", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    const apply = vi.spyOn(events, "applySeriesWrites");
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(OCT_12), patch: { title: "Last", rule: null } },
      deps,
    );
    expect(apply).toHaveBeenCalledTimes(1);
    expect(events.rows).toHaveLength(2);
    expect(events.rows.find((e) => e.id === SERIES)!.rule).toMatchObject({
      end: { kind: "until", until: "2026-10-12T03:59:59Z" },
    });
    expect(events.rows.find((e) => e.id !== SERIES)).toMatchObject({
      title: "Last",
      rule: null,
      recurringEventId: null,
      timing: { start: OCT_12 },
    });
    expect(undo.kind).toBe("series");
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("Does not repeat on an exception, targeted by id, stops the series there", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: byId(EXCEPTION), patch: { rule: null } },
      deps,
    );
    // The end of Sunday Nov 1 in New York (after the fall-back).
    expect(events.rows.find((e) => e.id === SERIES)!.rule).toMatchObject({
      end: { kind: "until", until: "2026-11-02T04:59:59Z" },
    });
    expect(events.rows.find((e) => e.id === EXCEPTION)).toBeUndefined();
    expect(events.rows.find((e) => e.id !== SERIES)).toMatchObject({
      title: "Retro",
      rule: null,
      recurringEventId: null,
      timing: { start: NOV_2 },
    });
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("Does not repeat on the first occurrence makes the series one event", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(OCT_5), patch: { title: "Kickoff", rule: null }, scope: "this" },
      deps,
    );
    expect(events.rows).toEqual([
      expect.objectContaining({ id: SERIES, title: "Kickoff", rule: null }),
    ]);
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  const stale = { lifeAreaId: null, areaGuess: "unsure" as const, areaSetByUser: false };
  const handSorted = { lifeAreaId: null, areaGuess: null, areaSetByUser: true };
  it.each([
    [
      "past the first occurrence, a new one-off is guessed",
      () => OCT_12,
      () => retro(),
      [AREA, "confident", false],
    ],
    [
      "on the first occurrence, the series row is guessed",
      () => OCT_5,
      () => retro(),
      [AREA, "confident", false],
    ],
    [
      "on a hand-sorted exception, its areas stay",
      () => NOV_2,
      () => ({ ...retro(), ...handSorted }),
      [null, null, true],
    ],
  ])("Does not repeat with a new title: %s", async (_l, at, exception, expected) => {
    const example = { title: "last", lifeAreaId: AREA, alsoLifeAreaIds: [], vector: [] };
    await integration.examples.upsert(USER_ID, example);
    events.rows = [series(stale), exception()];
    const before = stored(events.rows);
    const { undo } = await updateEvent(
      actor,
      { target: occurrence(at()), patch: { title: "Last", rule: null } },
      deps,
    );
    const oneOffRow = events.rows.find((e) => e.title === "Last" && e.rule === null)!;
    expect([oneOffRow.lifeAreaId, oneOffRow.areaGuess, oneOffRow.areaSetByUser]).toEqual(expected);
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("a rule change on an occurrence needs following or all", async () => {
    events.rows = [series(), retro()];
    const before = stored(events.rows);
    for (const scope of [undefined, "this"]) {
      await expectCode(
        updateEvent(actor, { target: occurrence(), patch: { rule: weeklyOn("TU") }, scope }, deps),
        "validation_failed",
      );
    }
    await expectCode(
      updateEvent(actor, { target: occurrence(), patch: { rule: null }, scope: "all" }, deps),
      "validation_failed",
    );
    expect(stored(events.rows)).toEqual(before);

    const { undo } = await updateEvent(
      actor,
      { target: occurrence(), patch: { rule: weeklyOn("TU") }, scope: "all" },
      deps,
    );
    // A new rule drops the exceptions, and the start moves onto it (Tuesday Oct 6).
    expect(events.rows).toEqual([
      expect.objectContaining({
        id: SERIES,
        rule: weeklyOn("TU"),
        timing: expect.objectContaining({ start: "2026-10-06T13:00:00Z" }),
      }),
    ]);
    await undoEdit(actor, undo, deps);
    expect(stored(events.rows)).toEqual(before);
  });

  it("Does not repeat on a one-off changes nothing else", async () => {
    events.rows = [oneOff()];
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { title: "Dinner", rule: null } },
      deps,
    );
    expect(undo).toMatchObject({ kind: "patch", eventId: ONE_OFF, fields: { title: "Lunch" } });
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch: { rule: null } }, deps),
      "validation_failed",
    );
  });

  it("a new event created repeating", async () => {
    const { id, undo } = await createEvent(actor, { ...create, rule: weeklyOn("TU") }, deps);
    expect(events.rows).toEqual([
      expect.objectContaining({
        id,
        rule: weeklyOn("TU"),
        timing: { ...create.timing, timeZone: CHICAGO },
      }),
    ]);
    expect(undo).toEqual({ kind: "series", writes: [{ op: "delete", id }] });
    await undoEdit(actor, undo, deps);
    expect(events.rows).toEqual([]);
  });
});

describe("hand-set areas teach Orbit", () => {
  const GYM = makeArea({ id: "9e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b" as typeof AREA, name: "Gym" });
  const input = {
    title: "Deadlift",
    timing: { kind: "timed", start: "2026-12-08T15:00:00Z", end: "2026-12-08T16:00:00Z" },
    lifeAreaId: AREA,
    location: null,
    meetingLink: null,
    notes: null,
    busy: true,
  };
  const example = () => integration.examples.rows.map(({ vector: _v, ...e }) => e);
  const areasOf = (id: EventId) => {
    const e = events.rows.find((r) => r.id === id)!;
    return [e.lifeAreaId, e.alsoLifeAreaIds, e.areaGuess, e.areaSetByUser];
  };
  beforeEach(() => {
    (deps.areas as FakeLifeAreaRepository).rows.push(GYM);
  });

  it("a create with both areas stores them, saves the example and re-sorts the same title", async () => {
    events.rows = [oneOff({ title: "deadlift!", areaGuess: "none" })];
    const picked = { ...input, alsoLifeAreaIds: [GYM.id], areaPicked: true };
    const { id } = await createEvent(actor, picked, deps);
    expect(areasOf(id)).toEqual([AREA, [GYM.id], null, true]);
    expect(example()).toEqual([
      { ownerId: USER_ID, title: "deadlift", lifeAreaId: AREA, alsoLifeAreaIds: [GYM.id] },
    ]);
    expect(areasOf(ONE_OFF)).toEqual([AREA, [GYM.id], "confident", false]);
  });

  it("a create whose area the user didn't pick (a planner's) keeps it but teaches nothing", async () => {
    events.rows = [oneOff({ title: "Deadlift", areaGuess: "none" })];
    const { id } = await createEvent(actor, input, deps);
    expect(areasOf(id)).toEqual([AREA, [], null, true]);
    expect(example()).toEqual([]);
    expect(areasOf(ONE_OFF)).toEqual([null, [], "none", false]);
  });

  it("an edit may keep the event's archived area while changing the other", async () => {
    events.rows = [oneOff({ lifeAreaId: ARCHIVED.id, areaSetByUser: true })];
    await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { lifeAreaId: ARCHIVED.id, alsoLifeAreaIds: [GYM.id] } },
      deps,
    );
    expect(areasOf(ONE_OFF)).toEqual([ARCHIVED.id, [GYM.id], null, true]);
    // An archived area the event doesn't have is still refused.
    events.rows = [oneOff()];
    await expectCode(
      updateEvent(
        actor,
        { target: byId(ONE_OFF), patch: { lifeAreaId: AREA, alsoLifeAreaIds: [ARCHIVED.id] } },
        deps,
      ),
      "validation_failed",
    );
  });

  it("a create without an area is guessed and teaches nothing", async () => {
    const { id } = await createEvent(actor, { ...input, lifeAreaId: null }, deps);
    expect(areasOf(id)[3]).toBe(false);
    expect(example()).toEqual([]);
  });

  it.each([
    ["the also area equal to the primary", { alsoLifeAreaIds: [AREA] }],
    ["an also area without a primary", { lifeAreaId: null, alsoLifeAreaIds: [GYM.id] }],
    ["an archived also area", { alsoLifeAreaIds: [ARCHIVED.id] }],
  ])("a create refuses %s", async (_label, extra) => {
    await expectCode(createEvent(actor, { ...input, ...extra }, deps), "validation_failed");
    expect(events.rows).toEqual([]);
  });

  it("an edit sets both areas, saves the example under the event's title, and undo restores", async () => {
    const same = "3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a" as EventId;
    events.rows = [
      oneOff({ areaGuess: "unsure", lifeAreaId: GYM.id }),
      oneOff({ id: same, title: "LUNCH", areaGuess: "none" }),
    ];
    const { undo } = await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { lifeAreaId: AREA, alsoLifeAreaIds: [GYM.id] } },
      deps,
    );
    expect(areasOf(ONE_OFF)).toEqual([AREA, [GYM.id], null, true]);
    expect(example()).toEqual([
      { ownerId: USER_ID, title: "lunch", lifeAreaId: AREA, alsoLifeAreaIds: [GYM.id] },
    ]);
    expect(areasOf(same)).toEqual([AREA, [GYM.id], "confident", false]);
    expect(undo).toMatchObject({ fields: { lifeAreaId: GYM.id, alsoLifeAreaIds: [] } });
  });

  it("an edit renaming and sorting learns the new title", async () => {
    events.rows = [oneOff()];
    await updateEvent(
      actor,
      { target: byId(ONE_OFF), patch: { title: "Brunch", lifeAreaId: null } },
      deps,
    );
    expect(example()).toEqual([
      { ownerId: USER_ID, title: "brunch", lifeAreaId: null, alsoLifeAreaIds: [] },
    ]);
  });

  it("a series edit with scope all learns the series' title", async () => {
    events.rows = [series({ areaSetByUser: false, areaGuess: "unsure" })];
    await updateEvent(
      actor,
      { target: occurrence(), patch: { lifeAreaId: GYM.id }, scope: "all" },
      deps,
    );
    expect(areasOf(SERIES)).toEqual([GYM.id, [], null, true]);
    expect(example()).toEqual([
      { ownerId: USER_ID, title: "standup", lifeAreaId: GYM.id, alsoLifeAreaIds: [] },
    ]);
  });

  it.each([
    ["the also area equal to the primary", { lifeAreaId: AREA, alsoLifeAreaIds: [AREA] }],
    ["an also area without a primary", { lifeAreaId: null, alsoLifeAreaIds: [GYM.id] }],
    ["an also area alone", { alsoLifeAreaIds: [GYM.id] }],
    ["another user's also area", { lifeAreaId: AREA, alsoLifeAreaIds: [BOBS_AREA.id] }],
  ])("an edit refuses %s", async (_label, patch) => {
    events.rows = [oneOff()];
    await expectCode(
      updateEvent(actor, { target: byId(ONE_OFF), patch }, deps),
      "validation_failed",
    );
    expect(events.rows).toEqual([oneOff()]);
  });

  it("a failure to learn never fails the save; the log has only a code", async () => {
    events.rows = [oneOff()];
    integration.examples.upsert = async () => {
      throw new DomainError("unavailable", "down");
    };
    await updateEvent(actor, { target: byId(ONE_OFF), patch: { lifeAreaId: AREA } }, deps);
    expect(areasOf(ONE_OFF)).toEqual([AREA, [], null, true]);
    expect(deps.warn).toHaveBeenCalledWith("area_guess.learn_failed", { code: "unavailable" });
  });
});
