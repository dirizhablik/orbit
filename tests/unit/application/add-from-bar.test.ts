import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import { wallTimeToInstant } from "@/modules/events/domain";
import type { Actor } from "@/modules/shared/application";
import type { EventId, LocalDate, UserId } from "@/modules/shared/domain";
import { addFromBar, planAdd } from "@/modules/tasks/application/add-from-bar";
import { undoTask } from "@/modules/tasks/application/use-cases";
import { readAddText } from "@/modules/tasks/domain";
import { BOB, instant, zone } from "../fixtures";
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
// Wednesday 2026-12-09, 3pm in New York.
const NOW = instant("2026-12-09T20:00:00Z");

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

let n = 0;
const event = (
  overrides: Partial<StoredEvent> & { start?: string; end?: string; ownerId?: UserId } = {},
) => {
  const { start = "2026-12-13T15:00:00Z", end = "2026-12-13T16:00:00Z", ...rest } = overrides;
  deps.events.rows.push({
    id: `bbbbbbbb-0000-4000-8000-${String(++n).padStart(12, "0")}` as EventId,
    ownerId: USER_ID,
    title: "Lab",
    timing: { kind: "timed", start: instant(start), end: instant(end), timeZone: NY },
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
    ...rest,
  });
};
const plan = (text: string) =>
  planAdd(actor, readAddText(text, { now: NOW, zone: NY, areas: [] }), NOW, deps);

describe("planAdd", () => {
  it("goes to the Inbox without a day, even with a due", async () => {
    expect(await plan("call mom")).toEqual({ kind: "inbox" });
    expect(await plan("essay due friday")).toEqual({ kind: "inbox" });
  });

  it("places a free day and time with no overlaps", async () => {
    expect(await plan("gym sunday 10am 1h")).toEqual({
      kind: "slot",
      start: wallTimeToInstant("2026-12-13" as LocalDate, 600, NY),
      end: "2026-12-13T16:00:00Z",
      overlaps: [],
    });
  });

  it("reports the event it overlaps; a touching event is not an overlap", async () => {
    event(); // Sunday 10-11am
    event({ title: "Before", start: "2026-12-13T14:00:00Z", end: "2026-12-13T15:00:00Z" });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({
      kind: "slot",
      overlaps: [{ title: "Lab" }],
    });
  });

  it("finds the first free slot when there is no time, or says the day is full", async () => {
    event({ start: "2026-12-13T14:00:00Z", end: "2026-12-13T15:00:00Z" });
    expect(await plan("gym sunday")).toMatchObject({ start: "2026-12-13T15:00:00Z", overlaps: [] });
    event({ start: "2026-12-13T00:00:00Z", end: "2026-12-14T12:00:00Z" });
    expect(await plan("gym sunday")).toEqual({ kind: "full" });
  });

  it("is past for a time earlier today, and for an earlier day", async () => {
    expect(await plan("study today 1pm")).toEqual({ kind: "past" });
    expect(await plan("study today 4pm")).toMatchObject({ kind: "slot" });
  });

  it("refuses a block that runs past midnight", async () => {
    expect(await plan("party sunday 11pm 2h")).toEqual({ kind: "midnight" });
    expect(await plan("party midnight")).toEqual({ kind: "midnight" });
  });

  it("starts 'tonight' at 6pm or later, after dinner's 6:30", async () => {
    expect(await plan("read tonight")).toMatchObject({
      kind: "slot",
      start: "2026-12-10T00:00:00Z",
    });
  });

  it("is full when lunch holds the only free half hour", async () => {
    event({ start: "2026-12-13T13:00:00Z", end: "2026-12-13T17:30:00Z" }); // 8:00-12:30
    event({ start: "2026-12-13T18:00:00Z", end: "2026-12-14T03:00:00Z" }); // 13:00-22:00
    expect(await plan("read sunday 30m")).toEqual({ kind: "full" });
  });

  it("stops slotting at 'No heavy work after'", async () => {
    event({ start: "2026-12-13T13:00:00Z", end: "2026-12-13T23:30:00Z" }); // 8:00-18:30
    event({ start: "2026-12-14T00:00:00Z", end: "2026-12-14T02:00:00Z" }); // 19:00-21:00 (dinner 18:30)
    expect(await plan("read sunday 30m")).toMatchObject({
      kind: "slot",
      start: "2026-12-14T02:00:00Z", // 21:00
    });
    deps.basics.routines.set(USER_ID, { ...DEFAULT_ROUTINE, heavyAfter: 1260 });
    expect(await plan("read sunday 30m")).toEqual({ kind: "full" });
  });

  it("stops slotting where wind-down starts: bed at 21:00 leaves nothing after 20:00", async () => {
    event({ start: "2026-12-13T13:00:00Z", end: "2026-12-13T23:30:00Z" }); // 8:00-18:30
    event({ start: "2026-12-14T00:00:00Z", end: "2026-12-14T01:00:00Z" }); // 19:00-20:00 (dinner 18:30)
    expect(await plan("read sunday 30m")).toMatchObject({
      kind: "slot",
      start: "2026-12-14T01:00:00Z", // 20:00
    });
    deps.basics.routines.set(USER_ID, { ...DEFAULT_ROUTINE, bed: 1260 });
    expect(await plan("read sunday 30m")).toEqual({ kind: "full" });
  });

  it("ignores all-day and free events, and expands series", async () => {
    event({
      timing: { kind: "all_day", startDate: "2026-12-13", endDate: "2026-12-14" } as never,
    });
    event({ busy: false });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [] });
    event({
      title: "Weekly",
      start: "2026-12-06T15:00:00Z",
      end: "2026-12-06T16:00:00Z",
      rule: { freq: "weekly", interval: 1, days: ["SU"], weekStart: "MO", end: { kind: "never" } },
    });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [{ title: "Weekly" }] });
  });

  it("ignores another user's events", async () => {
    event({ ownerId: BOB as UserId });
    expect(await plan("gym sunday 10am 1h")).toMatchObject({ overlaps: [] });
  });
});

const add = (input: unknown) => addFromBar(actor, input, deps, NOW);
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("addFromBar", () => {
  it("adds a scheduled task with its linked block; one Undo removes both", async () => {
    const result = await add({ text: "gym sunday 10am 1h" });
    expect(result).toMatchObject({ title: "Gym", start: "2026-12-13T15:00:00Z" });
    expect(deps.tasks.rows).toEqual([
      expect.objectContaining({
        id: result.id,
        ownerId: USER_ID,
        title: "Gym",
        estimateMinutes: 60,
        source: "orbit",
      }),
    ]);
    expect(deps.events.rows).toEqual([
      expect.objectContaining({
        id: result.eventId,
        ownerId: USER_ID,
        taskId: result.id,
        timing: expect.objectContaining({
          start: "2026-12-13T15:00:00Z",
          end: "2026-12-13T16:00:00Z",
        }),
      }),
    ]);
    expect(result.undo).toEqual({
      kind: "task_add_scheduled",
      taskId: result.id,
      eventId: result.eventId,
    });
    await undoTask(actor, result.undo, deps);
    expect(deps.tasks.rows).toEqual([]);
    expect(deps.events.rows).toEqual([]);
  });

  it("adds a task with a date due and no block, with the Inbox Undo", async () => {
    const result = await add({ text: "essay due friday" });
    expect(result).toMatchObject({ title: "Essay", start: null, eventId: null });
    expect(result.undo).toEqual({ kind: "task_delete", taskId: result.id });
    expect(deps.tasks.rows[0]).toMatchObject({
      due: { kind: "date", date: "2026-12-11", timeZone: NY },
    });
    expect(deps.events.rows).toEqual([]);
  });

  it("refuses a question and an empty or long text, writing nothing", async () => {
    expect(await code(add({ text: "what should I do tonight?" }))).toBe("validation_failed");
    expect(await code(add({ text: "   " }))).toBe("validation_failed");
    expect(await code(add({ text: "x".repeat(501) }))).toBe("validation_failed");
    expect(await code(add({ text: "gym", start: "tomorrow" }))).toBe("validation_failed");
    expect(deps.tasks.rows).toEqual([]);
  });

  it("uses the browser's start when it is on the read day, even off the plan", async () => {
    const result = await add({ text: "gym sunday 10am 1h", start: "2026-12-13T19:00:00Z" });
    expect(result.start).toBe("2026-12-13T19:00:00Z");
    expect(deps.events.rows[0]?.timing).toMatchObject({ start: "2026-12-13T19:00:00Z" });
  });

  it("plans again when the start is on another day or runs past midnight", async () => {
    // Saturday 10am New York: not the read day.
    const other = await add({ text: "gym sunday 10am 1h", start: "2026-12-12T15:00:00Z" });
    expect(other.start).toBe("2026-12-13T15:00:00Z");
    // Sunday 11:30pm New York for an hour: crosses into Monday.
    const late = await add({ text: "read sunday 10am 1h", start: "2026-12-14T04:30:00Z" });
    expect(late.start).toBe("2026-12-13T15:00:00Z");
  });

  it("reads the day in the profile zone, not the server's", async () => {
    deps.profiles = new FakeProfileRepository(newProfile({ timeZone: zone("Asia/Tokyo") }));
    // Sunday 1am in Tokyo (still Saturday in New York and UTC).
    const result = await add({ text: "gym sunday 10am 1h", start: "2026-12-12T16:00:00Z" });
    expect(result.start).toBe("2026-12-12T16:00:00Z");
  });

  it("ends the read day at its own midnight on the spring-forward date", async () => {
    // 2027-03-14 in New York is 23 hours; midnight is 04:00Z.
    const fits = await add({ text: "call mom mar 14", start: "2027-03-15T03:30:00Z" });
    expect(fits.start).toBe("2027-03-15T03:30:00Z");
    const over = await add({ text: "call dad mar 14", start: "2027-03-15T03:45:00Z" });
    expect(over.start).toBe("2027-03-14T12:00:00Z"); // 08:00 EDT, where off hours end
  });

  it("plans again when the start is before now, so a past time goes to the Inbox", async () => {
    // 10am today in New York; it is 3pm.
    const today = await add({ text: "gym today 10am", start: "2026-12-09T15:00:00Z" });
    expect(today).toMatchObject({ start: null, eventId: null, undo: { kind: "task_delete" } });
    // Dec 1 is gone, so the reader means next year's; the old day's start is not used.
    const dec1 = await add({ text: "gym dec 1", start: "2026-12-01T15:00:00Z" });
    expect(dec1.start).toBe("2027-12-01T14:00:00Z");
    expect(deps.events.rows).toHaveLength(1);
  });

  it("ignores a start when nothing schedules", async () => {
    const result = await add({ text: "call mom", start: "2026-12-13T15:00:00Z" });
    expect(result).toMatchObject({ start: null, eventId: null });
    expect(deps.events.rows).toEqual([]);
  });

  it("puts it in the Inbox when the day is full", async () => {
    event({ start: "2026-12-13T00:00:00Z", end: "2026-12-14T12:00:00Z" });
    const result = await add({ text: "gym sunday" });
    expect(result).toMatchObject({ start: null, eventId: null, undo: { kind: "task_delete" } });
    expect(deps.tasks.rows).toHaveLength(1);
    expect(deps.events.rows).toHaveLength(1); // only the busy day
  });

  it("deletes the new task when the block can't be created", async () => {
    const boom = new Error("insert failed");
    deps.events.insert = async () => {
      throw boom;
    };
    await expect(add({ text: "gym sunday 10am 1h" })).rejects.toBe(boom);
    expect(deps.tasks.rows).toEqual([]);
  });
});

describe("undoTask on task_add_scheduled", () => {
  it("is Couldn't undo when the block or the task is gone", async () => {
    const a = await add({ text: "gym sunday 10am 1h" });
    deps.events.rows = [];
    expect(await code(undoTask(actor, a.undo, deps))).toBe("not_found");
    expect(deps.tasks.rows).toHaveLength(1);

    const b = await add({ text: "run monday 10am" });
    deps.tasks.rows = deps.tasks.rows.filter((t) => t.id !== b.id);
    expect(await code(undoTask(actor, b.undo, deps))).toBe("not_found");
  });

  it("refuses an event that isn't the task's block, deleting nothing", async () => {
    const a = await add({ text: "gym sunday 10am 1h" });
    const b = await add({ text: "run monday 10am" });
    const forged = { kind: "task_add_scheduled", taskId: a.id, eventId: b.eventId };
    expect(await code(undoTask(actor, forged, deps))).toBe("not_found");
    expect(deps.tasks.rows).toHaveLength(2);
    expect(deps.events.rows).toHaveLength(2);
  });

  it("deletes nothing for another user", async () => {
    const a = await add({ text: "gym sunday 10am 1h" });
    const bob: Actor = { kind: "user", userId: BOB as UserId };
    expect(await code(undoTask(bob, a.undo, deps))).toBe("not_found");
    expect(deps.tasks.rows).toHaveLength(1);
    expect(deps.events.rows).toHaveLength(1);
  });
});
