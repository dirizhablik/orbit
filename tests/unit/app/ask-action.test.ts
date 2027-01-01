import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_TAP_WRITES } from "@/modules/assistant/domain";

vi.mock("server-only", () => ({}));

const warn = vi.fn();
const info = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({
  logger: () => ({ warn, info }),
}));
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: vi.fn() }));
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => ({}) }));
const assistant = vi.hoisted(() => ({ ask: vi.fn(), askChips: vi.fn() }));
vi.mock("@/modules/assistant/application", () => assistant);
vi.mock("@/app/(app)/data", () => ({ deps: vi.fn(), loadAssistantContext: vi.fn() }));

const event = vi.hoisted(() => ({
  createEventAction: vi.fn(),
  updateEventAction: vi.fn(),
  deleteEventAction: vi.fn(),
  undoEventAction: vi.fn(),
}));
vi.mock("@/app/(app)/event-action", () => event);
const task = vi.hoisted(() => ({
  addTaskAction: vi.fn(),
  scheduleTaskAction: vi.fn(),
  undoTaskAction: vi.fn(),
}));
vi.mock("@/app/(app)/task-action", () => task);
vi.mock("@/app/(app)/areas/actions", () => ({
  createHabitAction: vi.fn(),
  deleteHabitAction: vi.fn(),
}));

import { getActor } from "@/infrastructure/auth/get-actor";
import { applyBatchAction, askAction } from "@/app/(app)/ask-action";

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const CREATED = { kind: "delete", eventId: EVENT_ID };
const CREATE = { op: "create", input: { title: "Gym" } };
const ADD = { op: "addTask", input: { text: "Follow up" } };

beforeEach(() => {
  vi.resetAllMocks();
  event.createEventAction.mockResolvedValue({ ok: true, savedAt: 1, id: EVENT_ID, undo: CREATED });
  event.undoEventAction.mockResolvedValue({ ok: true, savedAt: 2 });
});

describe("applyBatchAction", () => {
  it("takes at most one tap's writes", async () => {
    const steps = (n: number) => Array.from({ length: n }, () => CREATE);
    expect(await applyBatchAction({ steps: steps(MAX_TAP_WRITES) })).toMatchObject({ ok: true });
    expect(await applyBatchAction({ steps: steps(MAX_TAP_WRITES + 1) })).toEqual({ ok: false });
  });

  it("a failed step undoes the ones before it: a plain failure, safe to send again", async () => {
    task.addTaskAction.mockResolvedValue({ ok: false });
    expect(await applyBatchAction({ steps: [CREATE, ADD] })).toEqual({ ok: false });
    expect(event.undoEventAction).toHaveBeenCalledWith(CREATED);
    expect(warn).not.toHaveBeenCalledWith("assistant.rollback_failed", expect.anything());
  });

  it("when that undo fails too, says some of it stayed, and logs only a code", async () => {
    task.addTaskAction.mockResolvedValue({ ok: false });
    event.undoEventAction.mockResolvedValue({ ok: false });
    expect(await applyBatchAction({ steps: [CREATE, ADD] })).toEqual({ ok: false, partial: true });
    expect(warn).toHaveBeenCalledWith("assistant.rollback_failed", { code: "undo_failed" });
  });
});

describe("askAction", () => {
  it("logs how the question was answered in ids and counts, never text", async () => {
    vi.mocked(getActor).mockResolvedValue({ userId: "user-1" } as never);
    assistant.ask.mockResolvedValue({
      answer: { intent: "ai", lines: ["Private reply"], actions: [], misfits: [] },
      log: {
        outcome: "ai",
        plans: 2,
        proposals: { sent: 3, valid: 2, dropped: 1 },
        snapshot: { events: 12, tasks: 4 },
      },
    });
    const result = await askAction({ question: "Private question" });
    expect(result).toMatchObject({ ok: true });
    expect(info).toHaveBeenCalledExactlyOnceWith("assistant.answered", {
      userId: "user-1",
      intent: "ai",
      outcome: "ai",
      plans: 2,
      proposalsSent: 3,
      proposalsValid: 2,
      proposalsDropped: 1,
      snapshotEvents: 12,
      snapshotTasks: 4,
      ms: expect.any(Number),
    });
  });
});
