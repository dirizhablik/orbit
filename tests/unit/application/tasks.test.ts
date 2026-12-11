import { beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/modules/shared/application";
import { TaskIdSchema, type TaskId } from "@/modules/shared/domain";
import {
  addTask,
  deleteTask,
  setTaskDone,
  undoTask,
  updateTask,
} from "@/modules/tasks/application/use-cases";
import type { TaskDeps } from "@/modules/tasks/application/task-repository";
import { BOB, instant, makeArea, makeTask } from "../fixtures";
import {
  FakeLifeAreaRepository,
  FakeProfileRepository,
  FakeTaskRepository,
  USER_ID,
} from "./fakes";
import { FakeEventRepository } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const NOW = instant("2026-12-09T15:00:00Z");
const AREA = makeArea();
const OTHER = makeArea({
  id: "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as typeof AREA.id,
  ownerId: BOB,
});
const ARCHIVED = makeArea({
  id: "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f" as typeof AREA.id,
  archivedAt: NOW,
});
const MINE = TaskIdSchema.parse("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f");
const BOBS = TaskIdSchema.parse("4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a");

let deps: TaskDeps & { events: FakeEventRepository };
let tasks: FakeTaskRepository;

beforeEach(() => {
  tasks = new FakeTaskRepository();
  const areas = new FakeLifeAreaRepository();
  areas.rows = [AREA, OTHER, ARCHIVED];
  deps = { tasks, areas, profiles: new FakeProfileRepository(), events: new FakeEventRepository() };
});

const seed = (overrides: Parameters<typeof makeTask>[0] = {}, ownerId = USER_ID) =>
  tasks.rows.push({ ...makeTask({ id: MINE, ...overrides }), ownerId });
const stored = (id: TaskId = MINE) => tasks.rows.find((t) => t.id === id);
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("addTask", () => {
  it("stores an Orbit task with the text defaults; Undo deletes it", async () => {
    const { id, title, undo } = await addTask(actor, { text: "  call the bank" }, deps, NOW);
    expect(title).toBe("Call the bank");
    expect(stored(id)).toMatchObject({
      ownerId: USER_ID,
      title: "Call the bank",
      source: "orbit",
      status: "todo",
      estimateMinutes: 30,
      completedAt: null,
      due: null,
      createdAt: NOW,
    });
    expect(undo).toEqual({ kind: "task_delete", taskId: id });
    await undoTask(actor, undo, deps);
    expect(stored(id)).toBeUndefined();
  });

  it("takes a given area when it's one of the user's active areas, else the title's", async () => {
    const given = await addTask(
      actor,
      { text: "Follow up: party", lifeAreaId: AREA.id },
      deps,
      NOW,
    );
    expect(stored(given.id)?.lifeAreaId).toBe(AREA.id);
    // An archived area (an old event kept it) and no area fall back to the title's guess.
    for (const lifeAreaId of [ARCHIVED.id, null]) {
      const { id } = await addTask(actor, { text: "Follow up: party", lifeAreaId }, deps, NOW);
      expect(stored(id)?.lifeAreaId).toBeNull();
    }
    expect(
      await code(addTask(actor, { text: "Follow up: party", lifeAreaId: OTHER.id }, deps, NOW)),
    ).toBe("validation_failed");
  });

  it("rejects empty text", async () => {
    expect(await code(addTask(actor, { text: "   " }, deps, NOW))).toBe("validation_failed");
  });
});

describe("updateTask", () => {
  it("changes length and area; Undo puts the old values back", async () => {
    seed({ estimateMinutes: 60, lifeAreaId: null });
    const { undo } = await updateTask(
      actor,
      { taskId: MINE, patch: { estimateMinutes: 90, lifeAreaId: AREA.id } },
      deps,
    );
    expect(stored()).toMatchObject({ estimateMinutes: 90, lifeAreaId: AREA.id });
    await undoTask(actor, undo, deps);
    expect(stored()).toMatchObject({ estimateMinutes: 60, lifeAreaId: null });
  });

  it("refuses an archived or another user's area", async () => {
    seed();
    for (const lifeAreaId of [ARCHIVED.id, OTHER.id]) {
      expect(await code(updateTask(actor, { taskId: MINE, patch: { lifeAreaId } }, deps))).toBe(
        "validation_failed",
      );
    }
  });

  it("refuses a Canvas task's title and due, allows its length", async () => {
    seed({ source: "canvas" });
    const due = { kind: "date", date: "2026-12-12", timeZone: "UTC" };
    expect(await code(updateTask(actor, { taskId: MINE, patch: { title: "X" } }, deps))).toBe(
      "validation_failed",
    );
    expect(await code(updateTask(actor, { taskId: MINE, patch: { due } }, deps))).toBe(
      "validation_failed",
    );
    await updateTask(actor, { taskId: MINE, patch: { estimateMinutes: 45 } }, deps);
    expect(stored()?.estimateMinutes).toBe(45);
  });
});

describe("setTaskDone", () => {
  it("done sets completedAt to now; Undo goes back to todo and null", async () => {
    seed();
    const { undo } = await setTaskDone(actor, { taskId: MINE, done: true }, deps, NOW);
    expect(stored()).toMatchObject({ status: "done", completedAt: NOW });
    await undoTask(actor, undo, deps);
    expect(stored()).toMatchObject({ status: "todo", completedAt: null });
  });

  it("un-done clears completedAt; Undo restores it", async () => {
    seed({ status: "done", completedAt: instant("2026-12-08T10:00:00Z") });
    const { undo } = await setTaskDone(actor, { taskId: MINE, done: false }, deps, NOW);
    expect(stored()).toMatchObject({ status: "todo", completedAt: null });
    await undoTask(actor, undo, deps);
    expect(stored()).toMatchObject({
      status: "done",
      completedAt: instant("2026-12-08T10:00:00Z"),
    });
  });
});

describe("deleteTask", () => {
  it("removes an Orbit task without a block; Undo restores id and createdAt", async () => {
    seed({ createdAt: instant("2026-11-01T08:00:00Z"), title: "Buy groceries" });
    const { undo } = await deleteTask(actor, { taskId: MINE }, deps);
    expect(stored()).toBeUndefined();
    await undoTask(actor, undo, deps);
    expect(stored()).toMatchObject({
      id: MINE,
      title: "Buy groceries",
      source: "orbit",
      createdAt: instant("2026-11-01T08:00:00Z"),
    });
  });

  it("refuses a task with a block and a Canvas task", async () => {
    seed({
      block: {
        eventId: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b" as never,
        start: NOW,
        end: instant("2026-12-09T16:00:00Z"),
      },
    });
    expect(await code(deleteTask(actor, { taskId: MINE }, deps))).toBe("validation_failed");
    tasks.rows = [];
    seed({ source: "canvas" });
    expect(await code(deleteTask(actor, { taskId: MINE }, deps))).toBe("validation_failed");
    expect(stored()).toBeDefined();
  });
});

describe("authorization", () => {
  it("another user's task is not_found in every use case", async () => {
    seed({ id: BOBS }, BOB);
    const ops = [
      updateTask(actor, { taskId: BOBS, patch: { estimateMinutes: 45 } }, deps),
      setTaskDone(actor, { taskId: BOBS, done: true }, deps, NOW),
      deleteTask(actor, { taskId: BOBS }, deps),
      undoTask(actor, { kind: "task_delete", taskId: BOBS }, deps),
      undoTask(
        actor,
        { kind: "task_status", taskId: BOBS, status: "todo", completedAt: null },
        deps,
      ),
    ];
    for (const op of ops) expect(await code(op)).toBe("not_found");
    expect(stored(BOBS)?.status).toBe("todo");
  });

  it("no actor is unauthenticated", async () => {
    expect(await code(addTask(null, { text: "x" }, deps, NOW))).toBe("unauthenticated");
    expect(await code(updateTask(null, {}, deps))).toBe("unauthenticated");
    expect(await code(setTaskDone(null, {}, deps, NOW))).toBe("unauthenticated");
    expect(await code(deleteTask(null, {}, deps))).toBe("unauthenticated");
    expect(await code(undoTask(null, {}, deps))).toBe("unauthenticated");
  });
});

describe("undoTask", () => {
  it("refuses to delete a task that has since got a block or is Canvas", async () => {
    seed({ source: "canvas" });
    expect(await code(undoTask(actor, { kind: "task_delete", taskId: MINE }, deps))).toBe(
      "validation_failed",
    );
  });

  it("refuses a forged patch Undo on a Canvas task", async () => {
    seed({ source: "canvas" });
    const forged = { kind: "task_patch", taskId: MINE, fields: { title: "Hacked" } };
    expect(await code(undoTask(actor, forged, deps))).toBe("validation_failed");
    expect(stored()?.title).toBe("Draft essay");
  });

  it("refuses another user's area in a patch or restore Undo, allows an archived one", async () => {
    seed();
    const patch = { kind: "task_patch", taskId: MINE, fields: { lifeAreaId: OTHER.id } };
    expect(await code(undoTask(actor, patch, deps))).toBe("validation_failed");
    const task = {
      id: BOBS,
      title: "T",
      lifeAreaId: OTHER.id,
      estimateMinutes: null,
      due: null,
      status: "todo",
      completedAt: null,
      createdAt: NOW,
    };
    expect(await code(undoTask(actor, { kind: "task_restore", task }, deps))).toBe(
      "validation_failed",
    );
    const own = { kind: "task_patch", taskId: MINE, fields: { lifeAreaId: ARCHIVED.id } };
    expect(await code(undoTask(actor, own, deps))).toBeNull();
  });

  it("refuses restoring an id that exists, as validation_failed", async () => {
    seed();
    const task = { ...makeTask({ id: MINE }), source: undefined };
    const { source: _s, calendarSourceId: _c, externalId: _e, block: _b, ...rest } = task;
    expect(await code(undoTask(actor, { kind: "task_restore", task: rest }, deps))).toBe(
      "validation_failed",
    );
  });

  it("refuses forged Undo payloads: empty title, status and completedAt that disagree", async () => {
    seed();
    const bad = [
      { kind: "task_patch", taskId: MINE, fields: { title: "  " } },
      { kind: "task_status", taskId: MINE, status: "done", completedAt: null },
      { kind: "task_status", taskId: MINE, status: "todo", completedAt: NOW },
    ];
    for (const undo of bad)
      expect(await code(undoTask(actor, undo, deps))).toBe("validation_failed");
  });
});
