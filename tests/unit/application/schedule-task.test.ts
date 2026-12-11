import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { undoEdit } from "@/modules/events/application";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import type { Actor } from "@/modules/shared/application";
import { TaskIdSchema, type EventId, type UserId } from "@/modules/shared/domain";
import { countInbox, getTaskList, scheduleTask } from "@/modules/tasks/application/schedule";
import { needsTime, type Task } from "@/modules/tasks/domain";
import { BOB, instant, makeArea, makeSource, makeTask, zone } from "../fixtures";
import {
  FakeBasicsRepository,
  FakePlaceRepository,
  FakeProfileRepository,
  FakeTaskRepository,
  newProfile,
  USER_ID,
} from "./fakes";
import { makeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const NY = zone("America/New_York");
const T1 = TaskIdSchema.parse("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f");
const T2 = TaskIdSchema.parse("4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a");
const T3 = TaskIdSchema.parse("5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b");
const T4 = TaskIdSchema.parse("6f7a8b9c-0d1e-4f2a-9b3c-4d5e6f7a8b9c");
const T5 = TaskIdSchema.parse("7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d");
const EV = "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as EventId;
const NOW = instant("2026-12-09T15:00:00Z");

const makeDeps = () => ({
  ...makeIntegrationDeps(),
  basics: new FakeBasicsRepository(),
  places: new FakePlaceRepository(),
  tasks: new FakeTaskRepository(),
  profiles: new FakeProfileRepository(newProfile({ timeZone: NY })),
});
let deps: ReturnType<typeof makeDeps>;
beforeEach(() => {
  deps = makeDeps();
});

const seed = (overrides: Partial<Task> = {}, ownerId: UserId = USER_ID) =>
  deps.tasks.rows.push({ ...makeTask({ id: T1, ...overrides }), ownerId });
const timed = (start: string, end: string) => ({
  kind: "timed" as const,
  start: instant(start),
  end: instant(end),
  timeZone: NY,
});
const event = (id: EventId, overrides: Partial<StoredEvent> = {}) =>
  deps.events.rows.push({
    id,
    ownerId: USER_ID,
    title: "Busy",
    timing: timed("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z"),
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    alsoLifeAreaId: null,
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("scheduleTask", () => {
  it("adds a linked event in the profile zone; Undo deletes it", async () => {
    seed({ title: "Write essay", estimateMinutes: 60 });
    const { id, undo } = await scheduleTask(
      actor,
      { taskId: T1, start: "2026-12-10T14:00:00Z" },
      deps,
      NOW,
    );
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.events.rows[0]).toMatchObject({
      id,
      title: "Write essay",
      taskId: T1,
      busy: true,
      areaSetByUser: false,
      timing: timed("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z"),
    });
    expect(undo).toEqual({ kind: "delete", eventId: id });
    await undoEdit(actor, undo, deps);
    expect(deps.events.rows).toHaveLength(0);
  });

  it("ends after the task's length", async () => {
    seed({ estimateMinutes: 45 });
    await scheduleTask(actor, { taskId: T1, start: "2026-12-10T14:00:00Z" }, deps, NOW);
    expect(deps.events.rows[0]?.timing).toMatchObject({ end: "2026-12-10T14:45:00Z" });
  });

  it("keeps the length across fall-back (9:00 EST on 2026-11-01)", async () => {
    seed({ estimateMinutes: 60 });
    await scheduleTask(actor, { taskId: T1, start: "2026-11-01T14:00:00Z" }, deps, NOW);
    expect(deps.events.rows[0]?.timing).toMatchObject({ end: "2026-11-01T15:00:00Z" });
  });

  it("refuses a block that hasn't ended, leaving one block", async () => {
    event(EV, { taskId: T1 });
    seed({
      block: {
        eventId: EV,
        start: instant("2026-12-10T14:00:00Z"),
        end: instant("2026-12-10T15:00:00Z"),
      },
    });
    expect(
      await code(scheduleTask(actor, { taskId: T1, start: "2026-12-11T14:00:00Z" }, deps, NOW)),
    ).toBe("validation_failed");
    expect(deps.events.rows).toHaveLength(1);
  });

  it("refuses a closed task and a bad start", async () => {
    seed({ status: "done" });
    expect(
      await code(scheduleTask(actor, { taskId: T1, start: "2026-12-10T14:00:00Z" }, deps, NOW)),
    ).toBe("validation_failed");
    expect(await code(scheduleTask(actor, { taskId: T1, start: "tomorrow" }, deps, NOW))).toBe(
      "validation_failed",
    );
  });

  it("moves a missed block; Undo puts the old timing back", async () => {
    const old = timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z");
    event(EV, { taskId: T1, timing: old });
    const block = {
      eventId: EV,
      start: instant("2026-12-08T14:00:00Z"),
      end: instant("2026-12-08T15:00:00Z"),
    };
    seed({ block });
    const { id, undo } = await scheduleTask(
      actor,
      { taskId: T1, start: "2026-12-10T14:00:00Z" },
      deps,
      NOW,
    );
    expect(id).toBe(EV);
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.events.rows[0]?.timing).toMatchObject({ start: "2026-12-10T14:00:00Z" });
    await undoEdit(actor, undo, deps);
    expect(deps.events.rows[0]?.timing).toEqual(old);
    expect(needsTime(makeTask({ block }), NOW)).toBe(true);
  });

  it("treats another user's task as missing", async () => {
    seed({}, BOB);
    expect(
      await code(scheduleTask(actor, { taskId: T1, start: "2026-12-10T14:00:00Z" }, deps, NOW)),
    ).toBe("not_found");
  });

  it("takes the area from a Canvas task's calendar default", async () => {
    const area = makeArea();
    deps.areas.rows = [area];
    const source = makeSource({ defaultLifeAreaId: area.id });
    deps.sources.rows = [source];
    seed({ source: "canvas", calendarSourceId: source.id, title: "Quiz" });
    await scheduleTask(actor, { taskId: T1, start: "2026-12-10T14:00:00Z" }, deps, NOW);
    expect(deps.events.rows[0]?.lifeAreaId).toBe(area.id);
  });
});

describe("getTaskList", () => {
  it("lists what needs a time by urgency, with distinct free slots", async () => {
    const later = { kind: "instant" as const, at: instant("2026-12-20T12:00:00Z") };
    const sooner = { kind: "instant" as const, at: instant("2026-12-12T12:00:00Z") };
    seed({ id: T1, due: later });
    seed({ id: T2, due: sooner });
    seed({ id: T3, due: null });
    seed({ id: T4, status: "done" });
    event(EV, { taskId: T5 });
    const future = {
      eventId: EV,
      start: instant("2026-12-10T14:00:00Z"),
      end: instant("2026-12-10T15:00:00Z"),
    };
    seed({ id: T5, block: future });
    const MISSED = TaskIdSchema.parse("8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e");
    seed({
      id: MISSED,
      due: { kind: "instant", at: instant("2026-12-30T12:00:00Z") },
      block: {
        eventId: EV,
        start: instant("2026-12-08T14:00:00Z"),
        end: instant("2026-12-08T15:00:00Z"),
      },
    });
    // 10:00 EST today is busy, and an all-day event doesn't block.
    event("aaaaaaaa-0000-4000-8000-000000000001" as EventId, {
      timing: timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"),
    });
    event("aaaaaaaa-0000-4000-8000-000000000002" as EventId, {
      timing: { kind: "all_day", startDate: "2026-12-09", endDate: "2026-12-10" } as never,
    });

    const list = await getTaskList(actor, instant("2026-12-09T15:00:00Z"), deps);
    expect(list.needsTime.map((t) => t.id)).toEqual([T2, T1, MISSED, T3]);
    expect(list.count).toBe(4);
    const starts = list.needsTime.map((t) => list.slots[t.id]);
    expect(new Set(starts).size).toBe(4);
    // 10:00 EST is busy, tasks run 120 minutes, and lunch holds 12:30-13:00: T2 takes 13:00-15:00.
    expect(starts[0]).toBe("2026-12-09T18:00:00Z");
    expect(starts[1]).toBe("2026-12-09T20:00:00Z");
  });

  it("does not slot a task over lunch, even when 12:30-13:00 is the only gap", async () => {
    seed({ id: T1, estimateMinutes: 30 });
    event("aaaaaaaa-0000-4000-8000-000000000003" as EventId, {
      timing: timed("2026-12-09T15:00:00Z", "2026-12-09T17:30:00Z"), // 10:00-12:30
    });
    event("aaaaaaaa-0000-4000-8000-000000000004" as EventId, {
      timing: timed("2026-12-09T18:00:00Z", "2026-12-10T03:00:00Z"), // 13:00-22:00
    });
    const list = await getTaskList(actor, instant("2026-12-09T15:00:00Z"), deps);
    expect(list.slots[T1]).not.toBe("2026-12-09T17:30:00Z");
    expect(Date.parse(list.slots[T1]!)).toBeGreaterThan(Date.parse("2026-12-10T03:00:00Z"));
  });

  it("slots nothing after wind-down starts: bed at 21:00 leaves 20:00 as the day's end", async () => {
    seed({ id: T1, estimateMinutes: 30 });
    event("aaaaaaaa-0000-4000-8000-000000000003" as EventId, {
      timing: timed("2026-12-09T15:00:00Z", "2026-12-10T01:00:00Z"), // 10:00-20:00
    });
    deps.basics.routines.set(USER_ID, { ...DEFAULT_ROUTINE, bed: 1260 });
    const list = await getTaskList(actor, NOW, deps);
    // Not 20:00 today: the next morning.
    expect(Date.parse(list.slots[T1]!)).toBeGreaterThan(Date.parse("2026-12-10T05:00:00Z"));
  });

  it("orders slots by due across Orbit and Canvas, with Canvas outside the Inbox", async () => {
    seed({ id: T1 });
    seed({
      id: T2,
      source: "canvas",
      due: { kind: "instant", at: instant("2026-12-10T12:00:00Z") },
    });
    const list = await getTaskList(actor, NOW, deps);
    expect(list.needsTime.map((t) => t.id)).toEqual([T1]);
    expect(list.canvas.map((t) => t.id)).toEqual([T2]);
    // The Canvas task is due tomorrow, so it gets the first free time before the undated task.
    expect(list.slots[T2]).toBe("2026-12-09T15:00:00Z");
    expect(Date.parse(list.slots[T1]!)).toBeGreaterThan(Date.parse(list.slots[T2]!));
  });

  it("gives a past-due Canvas task no slot, so it takes no time from the rest", async () => {
    // The feed can't say what was submitted: November's assignments stay open but past due.
    seed({
      id: T1,
      source: "canvas",
      due: { kind: "date", date: "2026-11-09" as never, timeZone: NY },
    });
    seed({
      id: T2,
      source: "canvas",
      due: { kind: "date", date: "2026-12-10" as never, timeZone: NY },
    });
    const list = await getTaskList(actor, NOW, deps);
    expect(list.canvas.map((t) => t.id).sort()).toEqual([T1, T2].sort());
    expect(list.slots[T1]).toBeUndefined();
    expect(list.slots[T2]).toBe("2026-12-09T15:00:00Z"); // 10:00 EST, now
  });

  it("still gives a past-due Orbit task a slot: the Inbox shows it", async () => {
    seed({ id: T1, due: { kind: "date", date: "2026-11-09" as never, timeZone: NY } });
    const list = await getTaskList(actor, NOW, deps);
    expect(list.slots[T1]).toBe("2026-12-09T15:00:00Z");
  });
});

describe("countInbox", () => {
  it("counts open Orbit tasks that need a time, missed ones included", async () => {
    const block = (start: string, end: string) => ({
      eventId: EV,
      start: instant(start),
      end: instant(end),
    });
    seed({ id: T1 });
    seed({ id: T2, block: block("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z") }); // missed
    seed({ id: T3, block: block("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z") }); // ahead
    seed({ id: T4, status: "done" });
    seed({ id: T5, source: "canvas" });
    seed({ id: T1 }, BOB);
    expect(await countInbox(actor, NOW, deps)).toBe(2);
  });
});
