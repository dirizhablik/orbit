import { describe, expect, it } from "vitest";
import {
  TaskPatchSchema,
  TaskUndoSchema,
  byUrgency,
  isOpenTask,
  missedStart,
  needsTime,
  pastDue,
  taskAreaId,
  taskFromText,
  taskLength,
  type Task,
} from "@/modules/tasks/domain";
import { LifeAreaIdSchema, TaskIdSchema, EventIdSchema } from "@/modules/shared/domain";
import { instant, makeArea, makeTask, zone } from "../fixtures";

const NOW = instant("2026-12-09T15:00:00Z");
const block = (start: string, end: string): Task["block"] => ({
  eventId: EventIdSchema.parse("9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d"),
  start: instant(start),
  end: instant(end),
});

describe("taskLength", () => {
  it("is 60 when there is no estimate", () => {
    expect(taskLength({ estimateMinutes: null })).toBe(60);
    expect(taskLength({ estimateMinutes: 45 })).toBe(45);
  });
});

describe("missedStart / needsTime", () => {
  const ended = block("2026-12-09T14:00:00Z", "2026-12-09T15:00:00Z");
  const future = block("2026-12-09T16:00:00Z", "2026-12-09T17:00:00Z");

  it("returns the block start once the block has ended", () => {
    expect(missedStart(makeTask({ block: ended }), NOW)).toBe(ended?.start);
    expect(missedStart(makeTask({ block: future }), NOW)).toBeNull();
    expect(missedStart(makeTask({ block: ended, status: "done" }), NOW)).toBeNull();
    expect(missedStart(makeTask(), NOW)).toBeNull();
  });

  it("needs a time when open and unscheduled or missed", () => {
    expect(needsTime(makeTask(), NOW)).toBe(true);
    expect(needsTime(makeTask({ block: future }), NOW)).toBe(false);
    expect(needsTime(makeTask({ block: ended }), NOW)).toBe(true);
    expect(needsTime(makeTask({ status: "done" }), NOW)).toBe(false);
  });

  it("keeps isOpenTask", () => {
    expect(isOpenTask({ status: "blocked" })).toBe(true);
    expect(isOpenTask({ status: "cancelled" })).toBe(false);
  });
});

describe("pastDue", () => {
  const ny = zone("America/New_York");
  const now = instant("2026-12-10T15:00:00Z"); // 10:00 EST, Thursday
  it("counts a date due as the whole local day", () => {
    const on = (date: string) =>
      pastDue(makeTask({ due: { kind: "date", date: date as never, timeZone: ny } }), now);
    expect(on("2026-12-10")).toBe(false);
    expect(on("2026-12-09")).toBe(true);
  });
  it("ends a date due at the next local midnight, on a DST day and in another zone", () => {
    // 2026-03-08 is 23 hours in New York: its day ends at 2026-03-09 04:00Z (EDT midnight).
    const spring = makeTask({ due: { kind: "date", date: "2026-03-08" as never, timeZone: ny } });
    expect(pastDue(spring, instant("2026-03-09T03:59:00Z"))).toBe(false);
    expect(pastDue(spring, instant("2026-03-09T04:00:00Z"))).toBe(true);
    const tokyo = zone("Asia/Tokyo");
    const due = makeTask({ due: { kind: "date", date: "2026-12-10" as never, timeZone: tokyo } });
    expect(pastDue(due, instant("2026-12-10T14:59:00Z"))).toBe(false); // 23:59 in Tokyo
    expect(pastDue(due, instant("2026-12-10T15:00:00Z"))).toBe(true);
  });
  it("is past from an instant due's exact time, and never without a due", () => {
    const at = (iso: string) =>
      pastDue(makeTask({ due: { kind: "instant", at: instant(iso) } }), now);
    expect(at("2026-12-10T15:00:00Z")).toBe(true);
    expect(at("2026-12-10T15:01:00Z")).toBe(false);
    expect(pastDue(makeTask({ due: null }), now)).toBe(false);
  });
});

describe("byUrgency", () => {
  const ny = zone("America/New_York");
  const id = (n: number) =>
    TaskIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  const dateDue = (d: string) => ({ kind: "date" as const, date: d as never, timeZone: ny });

  it("sorts due first by due, then undated newest first", () => {
    const noDueOld = makeTask({ id: id(1), createdAt: instant("2026-12-01T00:00:00Z") });
    const noDueNew = makeTask({ id: id(2), createdAt: instant("2026-12-05T00:00:00Z") });
    const dueFri = makeTask({ id: id(3), due: dateDue("2026-12-11") });
    const overdue = makeTask({
      id: id(4),
      due: { kind: "instant", at: instant("2026-12-08T00:00:00Z") },
    });
    const sorted = [noDueOld, dueFri, overdue, noDueNew].sort(byUrgency);
    expect(sorted).toEqual([overdue, dueFri, noDueNew, noDueOld]);
  });

  it("ranks a date due as the end of that local day", () => {
    const at = (s: string) => makeTask({ id: id(5), due: { kind: "instant", at: instant(s) } });
    const d = makeTask({ id: id(6), due: dateDue("2026-12-11") });
    const sorted = [at("2026-12-12T06:00:00Z"), d, at("2026-12-11T20:00:00Z")].sort(byUrgency);
    expect(sorted[1]).toBe(d);
  });

  it("handles a date due across the fall-back day (zone offset changes)", () => {
    const sun = makeTask({ id: id(7), due: dateDue("2026-11-01") });
    const early = makeTask({
      id: id(8),
      due: { kind: "instant", at: instant("2026-11-02T04:30:00Z") },
    });
    const late = makeTask({
      id: id(9),
      due: { kind: "instant", at: instant("2026-11-02T05:30:00Z") },
    });
    // end of Nov 1 in New York is 2026-11-02T05:00Z (EST after fall-back)
    expect([late, sun, early].sort(byUrgency)).toEqual([early, sun, late]);
  });
});

describe("taskFromText", () => {
  const gym = makeArea({
    id: LifeAreaIdSchema.parse("7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f"),
    kind: "fitness",
  });

  it("capitalizes, trims and defaults the length", () => {
    expect(taskFromText("  email Prof. Okafor ", [])).toMatchObject({
      title: "Email Prof. Okafor",
      estimateMinutes: 30,
    });
    expect(taskFromText("buy groceries", [])).toMatchObject({
      title: "Buy groceries",
      estimateMinutes: 60,
    });
    expect(taskFromText("texture study", []).estimateMinutes).toBe(60);
  });

  it("picks an area from keywords", () => {
    expect(taskFromText("gym", [gym]).lifeAreaId).toBe(gym.id);
  });
});

describe("taskAreaId", () => {
  const school = makeArea();
  const gym = makeArea({
    id: LifeAreaIdSchema.parse("7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f"),
    kind: "fitness",
  });

  it("uses the stored area while active", () => {
    expect(taskAreaId(makeTask({ lifeAreaId: school.id, title: "gym" }), null, [school, gym])).toBe(
      school.id,
    );
  });

  it("falls back to the keyword area when the stored one is archived", () => {
    const archived = { ...school, archivedAt: NOW };
    expect(
      taskAreaId(makeTask({ lifeAreaId: school.id, title: "gym" }), null, [archived, gym]),
    ).toBe(gym.id);
    expect(
      taskAreaId(makeTask({ lifeAreaId: school.id, title: "nap" }), null, [archived]),
    ).toBeNull();
  });
});

describe("schemas", () => {
  it("rejects bad patches", () => {
    expect(TaskPatchSchema.safeParse({ estimateMinutes: 20 }).success).toBe(false);
    expect(TaskPatchSchema.safeParse({ title: "   " }).success).toBe(false);
    expect(TaskPatchSchema.safeParse({}).success).toBe(false);
    expect(TaskPatchSchema.safeParse({ title: undefined }).success).toBe(false);
    expect(TaskPatchSchema.safeParse({ title: "x", status: "done" }).success).toBe(false);
    expect(TaskPatchSchema.safeParse({ estimateMinutes: 45 }).success).toBe(true);
  });

  it("rejects unknown keys on undo", () => {
    const base = { kind: "task_delete", taskId: "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f" };
    expect(TaskUndoSchema.safeParse(base).success).toBe(true);
    expect(TaskUndoSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe("TaskUndoSchema bounds", () => {
  const id = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
  it("rejects a blank title and a status that disagrees with completedAt", () => {
    const parse = (u: unknown) => TaskUndoSchema.safeParse(u).success;
    expect(parse({ kind: "task_patch", taskId: id, fields: { title: " " } })).toBe(false);
    expect(parse({ kind: "task_patch", taskId: id, fields: { title: "ok" } })).toBe(true);
    expect(parse({ kind: "task_status", taskId: id, status: "done", completedAt: null })).toBe(
      false,
    );
  });
});
