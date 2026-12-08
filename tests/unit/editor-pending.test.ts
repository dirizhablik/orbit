process.env.TZ = "Asia/Tokyo"; // nothing here may depend on the machine's zone

import { describe, expect, it } from "vitest";
import {
  applyPending,
  pendingOf,
  savesReducer,
  type Save,
  type Saves,
} from "@/components/editor/pending";
import type { CalendarDay, CalendarItem, EventPatch } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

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
  overdue: false,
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
const none = { updated: new Map(), deleted: new Set<string>(), created: [] };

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
      { updated: new Map([[a.key, patch]]), deleted: new Set([b.key]), created: [created] },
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

  it("returns the same days when nothing is pending", () => {
    expect(applyPending(days, none, NY)).toBe(days);
  });
});

describe("saves", () => {
  const empty: Saves = { saves: [], done: null };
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
      { type: "succeed", id: 2, done: null },
      { type: "refreshed" },
    );
    expect(state.saves).toEqual([{ ...update(1, { location: "Lab" }), failed: true }]);
    expect(pendingOf(state.saves).updated.get(a.key)).toEqual({ location: "Lab" });
  });

  it("a saved save stays shown until the server's days are refreshed, so nothing flickers back", () => {
    const done = {
      id: 1,
      text: "Event updated",
      undo: { kind: "patch", eventId: ID, fields: { title: "Old" } } as const,
    };
    const saved = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "succeed", id: 1, done },
    );
    expect(pendingOf(saved.saves).updated.get(a.key)).toEqual({ title: "X" });
    expect(saved.done).toEqual(done);
    const refreshed = savesReducer(saved, { type: "refreshed" });
    expect(refreshed.saves).toEqual([]);
    expect(refreshed.done).toEqual(done);
  });

  it("a refresh keeps saves still in flight or failed, and changes nothing when none is saved", () => {
    const state = run(
      { type: "start", save: update(1, { title: "X" }) },
      { type: "start", save: update(2, { title: "Y" }, b) },
      { type: "fail", id: 2 },
    );
    expect(savesReducer(state, { type: "refreshed" })).toBe(state);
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
});
