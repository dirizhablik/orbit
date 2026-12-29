process.env.TZ = "Asia/Tokyo"; // nothing here may depend on the machine's zone

import { describe, expect, it } from "vitest";
import {
  applyPending,
  batchKeys,
  itemQueueKey,
  keyOf,
  pendingOf,
  savesReducer,
  withPatch,
  withSleepSaves,
  type Save,
  type Saves,
} from "@/components/editor/pending";
import type { SleepOverride } from "@/modules/basics/domain";
import type { CalendarDay, CalendarItem, EventPatch } from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TaskId, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;
const ID = "11111111-1111-4111-8111-111111111111" as never;

const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: { kind: "timed", start: at("2026-12-08T14:00:00Z"), end: at("2026-12-08T15:15:00Z") },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: "Room 1",
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: ID },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaIds: [],
  areaGuess: null,
  overdue: false,
  task: null,
  ...over,
});

const day = (date: string, timed: CalendarItem[]): CalendarDay => ({
  date: d(date),
  allDay: [],
  timed,
  due: [],
});
const a = item();
const b = item({
  key: "event:2",
  title: "Gym",
  timing: { kind: "timed", start: at("2026-12-08T20:00:00Z"), end: at("2026-12-08T21:00:00Z") },
});
const days = [day("2026-12-08", [a, b]), day("2026-12-09", [])];
const none = {
  updated: new Map(),
  deleted: new Set<string>(),
  created: [],
  scheduled: new Map<TaskId, Instant>(),
  closed: new Set<TaskId>(),
  meals: [],
  sleeps: [],
};

describe("applyPending", () => {
  it("patches, moves, deletes and adds items", () => {
    const created = item({
      key: "new:1",
      title: "New",
      timing: { kind: "all_day", startDate: d("2026-12-08"), endDate: d("2026-12-10") },
    });
    const patch: EventPatch = {
      title: "Moved",
      timing: { kind: "timed", start: at("2026-12-09T14:00:00Z"), end: at("2026-12-09T15:00:00Z") },
    };
    const result = applyPending(
      days,
      {
        ...none,
        updated: new Map([[a.key, patch]]),
        deleted: new Set([b.key]),
        created: [created],
      },
      NY,
    );
    expect(result.map((x) => x.timed.map((i) => i.title))).toEqual([[], ["Moved"]]);
    expect(result[1]!.timed[0]!.location).toBe("Room 1"); // fields not in the patch are the server's
    expect(result.map((x) => x.allDay.map((i) => i.title))).toEqual([["New"], ["New"]]);
  });

  it("keeps timed items sorted by start", () => {
    const early = { timing: { ...a.timing, start: at("2026-12-08T13:00:00Z") } } as EventPatch;
    const result = applyPending(days, { ...none, updated: new Map([[b.key, early]]) }, NY);
    expect(result[0]!.timed.map((i) => i.title)).toEqual(["Gym", "Lecture"]);
  });

  it("a Due row being checked off leaves; one being scheduled reads as scheduled", () => {
    const T1 = "00000000-0000-4000-8000-000000000001" as TaskId;
    const T2 = "00000000-0000-4000-8000-000000000002" as TaskId;
    const due = (id: TaskId): CalendarItem =>
      item({
        key: `task:${id}`,
        kind: "due",
        ref: null,
        timing: { kind: "due", at: null, date: d("2026-12-09") },
        task: { id, done: false, blockStart: at("2026-12-01T20:00:00Z"), missed: true },
      });
    const start = at("2026-12-10T14:00:00Z");
    const [, next] = applyPending(
      [days[0]!, { ...days[1]!, due: [due(T1), due(T2)] }],
      { ...none, closed: new Set([T1]), scheduled: new Map([[T2, start]]) },
      NY,
    );
    expect(next!.due.map((i) => i.task)).toEqual([
      { id: T2, done: false, blockStart: start, missed: false },
    ]);
  });

  it("returns the same days when nothing is pending", () => {
    expect(applyPending(days, none, NY)).toBe(days);
  });
});

describe("saves", () => {
  const empty: Saves = {
    saves: [],
    done: null,
    asOf: Number.NEGATIVE_INFINITY,
    undoFailed: false,
  };
  const update = (id: number, patch: EventPatch, of: CalendarItem = a): Save => ({
    id,
    failed: false,
    op: "update",
    input: { target: { kind: "event", id: ID }, patch },
    item: of,
  });
  const run = (...events: Parameters<typeof savesReducer>[1][]) =>
    events.reduce(savesReducer, empty);

  it("a newer save of a field strips it from an older failed one, so Retry can't overwrite it", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X", location: "Lab" }) },
      { type: "fail", id: 1 },
      { type: "start", save: update(2, { title: "Y" }) },
      { type: "succeed", id: 2, done: null, savedAt: 100 },
      { type: "refreshed", asOf: 100 },
    );
    expect(state.saves).toEqual([{ ...update(1, { location: "Lab" }), failed: true }]);
    expect(pendingOf(state.saves).updated.get(a.key)).toEqual({ location: "Lab" });
  });

  it("a newer meal change drops an older failed one of the same meal, so Retry can't write it back", () => {
    const meal = (id: number, action: "move" | "skip", minute?: number, name = "lunch"): Save => ({
      id,
      failed: false,
      op: "meal",
      action,
      input: {
        date: d("2026-12-08"),
        meal: name as never,
        ...(minute !== undefined && { minute }),
      },
      item: null,
      text: "",
    });
    const state = run(
      { type: "start", save: meal(1, "move", 795) }, // lunch to 1:15pm
      { type: "fail", id: 1 },
      { type: "start", save: meal(2, "skip", undefined, "dinner") }, // dinner fails too
      { type: "fail", id: 2 },
      { type: "start", save: meal(3, "move", 840) }, // lunch to 2pm
      { type: "succeed", id: 3, done: null, savedAt: 100 },
    );
    // Retry resends the failed saves: lunch's 1:15pm is gone; dinner's own failure stays.
    expect(state.saves.filter((s) => s.failed).map((s) => s.id)).toEqual([2]);
    expect(pendingOf(state.saves).meals.map((s) => s.id)).toEqual([3]);
  });

  it("a meal change that fails after a newer one of the same meal started is dropped, not kept for Retry", () => {
    const meal = (id: number, minute: number, name = "lunch"): Save => ({
      id,
      failed: false,
      op: "meal",
      action: "move",
      input: { date: d("2026-12-08"), meal: name as never, minute },
      item: null,
      text: "",
    });
    const state = run(
      { type: "start", save: meal(1, 600) }, // lunch to 10am
      { type: "start", save: meal(2, 660) }, // lunch to 11am, queued behind it
      { type: "start", save: meal(3, 1200, "dinner") },
      { type: "fail", id: 1 }, // 10am fails: Retry would write it over 11am
      { type: "fail", id: 3 }, // dinner has no newer change: it waits for Retry
      { type: "succeed", id: 2, done: null, savedAt: 100 },
    );
    expect(state.saves.map((s) => [s.id, s.failed])).toEqual([
      [2, false],
      [3, true],
    ]);
  });

  it("a saved save stays shown until a view shows server days read after it", () => {
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const saved = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(pendingOf(saved.saves).updated.get(a.key)).toEqual({ title: "X" });
    expect(saved.done).toEqual(done);
    // Days read before the write don't have it: it stays, so nothing flickers back.
    const older = savesReducer(saved, { type: "refreshed", asOf: 99 });
    expect(pendingOf(older.saves).updated.get(a.key)).toEqual({ title: "X" });
    const fresh = savesReducer(older, { type: "refreshed", asOf: 100 });
    expect(fresh.saves).toEqual([]);
    expect(fresh.done).toEqual(done);
  });

  it("days read after the write that arrive before the success: the success drops it at once", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "refreshed", asOf: 200 },
      { type: "succeed", id: 1, done: null, savedAt: 150 },
    );
    expect(state.saves).toEqual([]);
  });

  it("one save's refresh, read before another's write, keeps the other shown", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: update(2, { title: "Y" }, b) },
      { type: "succeed", id: 1, done: null, savedAt: 100 },
      { type: "succeed", id: 2, done: null, savedAt: 120 },
      { type: "refreshed", asOf: 110 },
    );
    expect(state.saves.map((s) => s.id)).toEqual([2]);
  });

  it("a server clock behind the action's still drops a saved save, at the second refresh after it", () => {
    const saved = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "succeed", id: 1, done: null, savedAt: 100 },
      { type: "refreshed", asOf: 50 },
    );
    expect(saved.saves.map((s) => s.id)).toEqual([1]);
    expect(savesReducer(saved, { type: "refreshed", asOf: 50 }).saves).toHaveLength(1);
    expect(savesReducer(saved, { type: "refreshed", asOf: 60 }).saves).toEqual([]);
  });

  it("a refresh keeps saves in flight or failed, and returns the same state when nothing changes", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: update(2, { title: "Y" }, b) },
      { type: "fail", id: 2 },
      { type: "refreshed", asOf: 50 },
    );
    expect(state.saves.map((s) => s.id)).toEqual([1, 2]);
    expect(savesReducer(state, { type: "refreshed", asOf: 50 })).toBe(state);
    expect(savesReducer(state, { type: "refreshed", asOf: 40 })).toBe(state);
  });

  it("a new save of the same item hides the older Undo toast (its undo is stale); others keep it", () => {
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const saved = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(savesReducer(saved, { type: "start", save: update(2, { title: "Z" }, b) }).done).toEqual(
      done,
    );
    expect(savesReducer(saved, { type: "start", save: update(3, { title: "Y" }) }).done).toBeNull();
  });

  it("an Ask Orbit batch's Undo goes stale when any item it wrote is saved again", () => {
    const done = {
      id: 1,
      text: "Skipped",
      key: "batch:1",
      keys: [a.key, "task:t1"],
      undo: { kind: "batch", steps: [{ event: { kind: "delete", eventId: ID } }] } as const,
    } as NonNullable<Saves["done"]>;
    const saved = run(
      { type: "start", save: update(1, { title: "X" }, b) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(savesReducer(saved, { type: "start", save: update(2, { title: "Z" }, b) }).done).toEqual(
      done,
    );
    expect(savesReducer(saved, { type: "start", save: update(3, { title: "Y" }) }).done).toBeNull();
    // A later save that started first and is still in flight also stales it.
    const racing = run(
      { type: "start", save: update(1, { title: "X" }, b) },
      { type: "start", save: update(2, { title: "Y" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(racing.done).toBeNull();
  });

  it("a batch writing an item makes that item's older Undo stale, started or in flight", () => {
    const batch = (id: number): Save => ({
      id,
      failed: false,
      op: "batch",
      input: { steps: [] },
      item: null,
      text: "Now from 9pm",
      keys: [a.key],
    });
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const saved = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(saved.done).toEqual(done);
    expect(savesReducer(saved, { type: "start", save: batch(2) }).done).toBeNull();
    // The edit's success arrives while the batch of its item is in flight: no Undo.
    const racing = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: batch(2) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(racing.done).toBeNull();
  });

  it("a batch's keys: the items named before, and what its Undo deletes", () => {
    expect(itemQueueKey("event:abc")).toBe("event:abc");
    expect(itemQueueKey("event:abc:2026-12-12T02:00:00.000Z")).toBe("series:abc");
    expect(
      batchKeys(["series:abc"], {
        kind: "batch",
        steps: [
          { event: { kind: "delete", eventId: ID } },
          { task: { kind: "task_delete", taskId: "t9" as TaskId } },
          { habit: ID },
        ],
      }),
    ).toEqual(["series:abc", `event:${ID}`, "task:t9"]);
  });

  it("an older save that succeeds after a newer save of its item started brings no Undo", () => {
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: update(2, { location: "Y" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(state.done).toBeNull();
  });

  it("an older save left with no fields is dropped", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "fail", id: 1 },
      { type: "start", save: update(2, { title: "Y" }) },
    );
    expect(state.saves.map((s) => s.id)).toEqual([2]);
  });

  it("a delete drops earlier updates of the item; other items are untouched", () => {
    const other = update(2, { title: "Z" }, b);
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: other },
      {
        type: "start",
        save: { id: 3, failed: false, op: "delete", input: { target: a.ref! }, item: a },
      },
    );
    expect(state.saves.map((s) => s.id)).toEqual([2, 3]);
  });

  it("a retry keeps its place and its patch", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "fail", id: 1 },
      { type: "start", save: update(1, { title: "X" }) },
    );
    expect(state.saves).toEqual([update(1, { title: "X" })]);
  });

  it("merges an item's pending patches in order", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X", busy: false }) },
      { type: "start", save: update(2, { location: "Lab" }) },
    );
    expect(pendingOf(state.saves).updated.get(a.key)).toEqual({
      title: "X",
      busy: false,
      location: "Lab",
    });
  });

  it("a held save shows in the overlay and unhold removes it", () => {
    const held = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "hold", save: update(2, { title: "Y", busy: false }) },
    );
    expect(held.saves.map((s) => [s.id, s.held])).toEqual([
      [1, undefined],
      [2, true],
    ]);
    expect(pendingOf(held.saves).updated.get(a.key)).toEqual({ title: "Y", busy: false });
    const back = savesReducer(held, { type: "unhold", id: 2 });
    expect(back.saves.map((s) => s.id)).toEqual([1]);
    expect(pendingOf(back.saves).updated.get(a.key)).toEqual({ title: "X" });
  });

  it("a held save stales no Undo: an older save that succeeds while it waits brings its Undo", () => {
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "hold", save: update(2, { title: "Y" }) },
      { type: "succeed", id: 1, done, savedAt: 100 },
    );
    expect(state.done).toEqual(done);
  });

  it("starting a held save makes it a new save: it strips older fields and stales the older Undo", () => {
    const done = {
      id: 1,
      text: "Event updated",
      key: a.key,
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const held = savesReducer(
      run(
        { type: "start", save: update(1, { title: "X", location: "Lab" }) },
        { type: "fail", id: 1 },
        { type: "start", save: update(2, { busy: false }, b) },
      ),
      { type: "hold", save: update(3, { title: "Y" }) },
    );
    const waiting = { ...held, done };
    const chosen = savesReducer(waiting, { type: "start", save: update(3, { title: "Y" }) });
    expect(chosen.saves.map((s) => [s.id, s.held])).toEqual([
      [1, undefined],
      [2, undefined],
      [3, undefined],
    ]);
    expect(chosen.saves[0]).toMatchObject({ input: { patch: { location: "Lab" } } });
    expect(chosen.saves[0]).not.toMatchObject({ input: { patch: { title: "X" } } });
    expect(chosen.done).toBeNull();
  });

  it("saves of two occurrences of one series share a key", () => {
    const SERIES = "22222222-2222-4222-8222-222222222222";
    const occurrence = (start: string) =>
      item({
        key: `event:${SERIES}:${start}`,
        ref: { kind: "occurrence", seriesId: SERIES as never, originalStart: at(start) },
        repeat: "Weekly on Tuesday",
      });
    const first = update(1, { title: "X" }, occurrence("2026-12-08T14:00:00Z"));
    const second = update(2, { title: "Y" }, occurrence("2026-12-15T14:00:00Z"));
    expect(keyOf(first)).toBe(`series:${SERIES}`);
    expect(keyOf(second)).toBe(keyOf(first));
    expect(keyOf(update(3, { title: "Z" }))).toBe(a.key); // a one-off keeps its own key
  });
});

describe("withPatch", () => {
  const area = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as LifeAreaId;

  it("an area the user sets is no guess, and an also area left out goes", () => {
    const guessed = item({ lifeAreaId: area(1), alsoLifeAreaIds: [area(2)], areaGuess: "unsure" });
    expect(withPatch(guessed, { lifeAreaId: area(3) })).toMatchObject({
      lifeAreaId: area(3),
      alsoLifeAreaIds: [],
      areaGuess: null,
    });
    expect(withPatch(guessed, { lifeAreaId: area(3), alsoLifeAreaIds: [area(1)] })).toMatchObject({
      alsoLifeAreaIds: [area(1)],
    });
    expect(withPatch(guessed, { title: "X" })).toMatchObject({ areaGuess: "unsure" });
  });
});

describe("withSleepSaves", () => {
  const night = d("2026-12-08");
  const sleep = (
    id: number,
    change: { bed: number; wake: number } | null,
    failed = false,
  ): Save => ({
    id,
    failed,
    op: "sleep",
    ...(change
      ? { action: "move", input: { night, ...change } }
      : { action: "reset", input: { night } }),
    item: null,
    text: "",
  });
  const server: SleepOverride[] = [
    { night, bed: 0, wake: 480 },
    { night: d("2026-12-07"), bed: 1380, wake: 420 },
  ];

  it("applies pending sleep changes over the server's overrides, in order", () => {
    const pending = pendingOf([
      sleep(1, { bed: 1380, wake: 480 }),
      sleep(2, { bed: 1410, wake: 510 }),
    ]);
    expect(withSleepSaves(server, pending.sleeps)).toEqual([
      { night: d("2026-12-07"), bed: 1380, wake: 420 },
      { night, bed: 1410, wake: 510 },
    ]);
  });

  it("a reset removes the night's override; a night with none gains one", () => {
    expect(withSleepSaves(server, pendingOf([sleep(1, null)]).sleeps)).toEqual([server[1]]);
    expect(withSleepSaves([], pendingOf([sleep(1, { bed: 60, wake: 540 })]).sleeps)).toEqual([
      { night, bed: 60, wake: 540 },
    ]);
  });

  it("drops failed changes, so the night goes back to the server's", () => {
    const pending = pendingOf([sleep(1, { bed: 1380, wake: 480 }, true)]);
    expect(withSleepSaves(server, pending.sleeps)).toEqual(server);
  });

  it("is queued per night, and a newer change drops an older failed one of the same night", () => {
    expect(keyOf(sleep(1, null))).toBe(`sleep:${night}`);
    const events: Parameters<typeof savesReducer>[1][] = [
      { type: "start", save: sleep(1, { bed: 1380, wake: 480 }) },
      { type: "fail", id: 1 },
      { type: "start", save: sleep(2, { bed: 1410, wake: 510 }) },
    ];
    const state = events.reduce(savesReducer, {
      saves: [],
      done: null,
      asOf: Number.NEGATIVE_INFINITY,
      undoFailed: false,
    });
    expect(state.saves.map((s) => s.id)).toEqual([2]);
  });

  it("a saved Undo takes away the undone change's overlay, and only that one", () => {
    const undo: Save = {
      id: 3,
      failed: false,
      op: "undo",
      input: { night, previous: null },
      item: null,
      key: `sleep:${night}`,
    };
    const events: Parameters<typeof savesReducer>[1][] = [
      { type: "start", save: sleep(1, { bed: 1380, wake: 480 }) },
      { type: "succeed", id: 1, done: null, savedAt: 5 },
      { type: "start", save: sleep(2, { bed: 1410, wake: 510 }) },
      { type: "succeed", id: 2, done: null, savedAt: 6 },
      { type: "start", save: undo },
      { type: "succeed", id: 3, done: null, savedAt: 7 },
    ];
    const state = events.reduce(savesReducer, {
      saves: [],
      done: null,
      asOf: 0,
      undoFailed: false,
    });
    // Undoing the 23:30 move goes back to the 23:00 one, still drawn until a refresh.
    expect(withSleepSaves(server, pendingOf(state.saves).sleeps)).toContainEqual({
      night,
      bed: 1380,
      wake: 480,
    });
    expect(state.saves.map((s) => s.id)).toEqual([1, 3]);
  });
});
