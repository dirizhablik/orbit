import { describe, expect, it } from "vitest";
import { DomainError } from "@/modules/shared/domain";
import {
  TaskSchema,
  canTransitionTask,
  isOpenTask,
  remainingMinutes,
  transitionTask,
} from "@/modules/tasks/domain";
import { instant, makeTask } from "../fixtures";

const NOW = instant("2026-01-06T12:00:00Z");

describe("task schema", () => {
  it("accepts a valid task", () => {
    expect(TaskSchema.safeParse(makeTask()).success).toBe(true);
  });

  it("distinguishes instant deadlines from whole-day deadlines", () => {
    const dated = makeTask({
      deadline: TaskSchema.shape.deadline.parse({
        kind: "date",
        date: "2026-01-09",
        timeZone: "Europe/London",
      }),
    });
    expect(TaskSchema.safeParse(dated).success).toBe(true);
    expect(TaskSchema.shape.deadline.safeParse({ kind: "date", date: "2026-01-09" }).success).toBe(
      false,
    );
  });

  it("keeps completedAt consistent with status", () => {
    expect(TaskSchema.safeParse({ ...makeTask(), status: "done" }).success).toBe(false);
    expect(
      TaskSchema.safeParse({ ...makeTask(), completedAt: "2026-01-06T12:00:00Z" }).success,
    ).toBe(false);
  });

  it("rejects a task that is its own parent", () => {
    const task = makeTask();
    expect(TaskSchema.safeParse({ ...task, parentTaskId: task.id }).success).toBe(false);
  });

  it("rejects blank titles and negative effort", () => {
    expect(TaskSchema.safeParse({ ...makeTask(), title: "   " }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...makeTask(), spentMinutes: -5 }).success).toBe(false);
  });
});

describe("task transitions", () => {
  it("sets completedAt when done and clears it when reopened", () => {
    const done = transitionTask(makeTask(), "done", NOW);
    expect(done.status).toBe("done");
    expect(done.completedAt).toBe(NOW);
    expect(done.updatedAt).toBe(NOW);

    const reopened = transitionTask(done, "todo", NOW);
    expect(reopened.completedAt).toBeNull();
  });

  it("rejects transitions that skip required steps", () => {
    const blocked = makeTask({ status: "blocked" });
    expect(canTransitionTask("blocked", "done")).toBe(false);
    expect(() => transitionTask(blocked, "done", NOW)).toThrow(DomainError);
  });

  it("does not mutate the original task", () => {
    const task = makeTask();
    transitionTask(task, "in_progress", NOW);
    expect(task.status).toBe("todo");
  });
});

describe("task effort", () => {
  it("derives remaining effort and never goes negative", () => {
    expect(remainingMinutes({ estimatedMinutes: 120, spentMinutes: 30 })).toBe(90);
    expect(remainingMinutes({ estimatedMinutes: 60, spentMinutes: 90 })).toBe(0);
    expect(remainingMinutes({ estimatedMinutes: null, spentMinutes: 10 })).toBeNull();
  });

  it("treats done and cancelled tasks as closed", () => {
    expect(isOpenTask({ status: "blocked" })).toBe(true);
    expect(isOpenTask({ status: "done" })).toBe(false);
    expect(isOpenTask({ status: "cancelled" })).toBe(false);
  });
});
