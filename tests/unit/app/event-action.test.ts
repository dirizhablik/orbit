import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const ACTOR = { userId: "11111111-1111-4111-8111-111111111111" };
const getActor = vi.fn();
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: () => getActor() }));

const warn = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({ logger: () => ({ warn }) }));

const fakeDeps = { marker: "deps" };
vi.mock("@/app/(app)/data", () => ({ deps: async () => fakeDeps }));

const createEvent = vi.fn();
const updateEvent = vi.fn();
const deleteEvent = vi.fn();
const undoEdit = vi.fn();
vi.mock("@/modules/events/application/edit-events", () => ({
  createEvent: (...args: unknown[]) => createEvent(...args),
  updateEvent: (...args: unknown[]) => updateEvent(...args),
  deleteEvent: (...args: unknown[]) => deleteEvent(...args),
  undoEdit: (...args: unknown[]) => undoEdit(...args),
}));

const answerArea = vi.fn();
vi.mock("@/modules/area-guess/application/use-cases", () => ({
  answerArea: (...args: unknown[]) => answerArea(...args),
}));

import {
  answerAreaAction,
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
} from "@/app/(app)/event-action";

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const UNDO = { kind: "patch", eventId: EVENT_ID, fields: { title: "Old" } };
const UPDATE = { target: { kind: "event", id: EVENT_ID }, patch: { title: "Secret plans" } };

beforeEach(() => {
  vi.resetAllMocks();
  getActor.mockResolvedValue(ACTOR);
});

describe("event actions", () => {
  it("update: returns the undo and the time after the write, and refreshes the layout", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000 });
    updateEvent.mockImplementation(async () => {
      vi.setSystemTime(2_000); // the write takes a second
      return { undo: UNDO };
    });
    expect(await updateEventAction(UPDATE)).toEqual({ ok: true, savedAt: 2_000, undo: UNDO });
    vi.useRealTimers();
    expect(updateEvent).toHaveBeenCalledWith(ACTOR, UPDATE, fakeDeps);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("create, delete and undo pass the input through", async () => {
    createEvent.mockResolvedValue({ id: EVENT_ID, undo: { kind: "delete", eventId: EVENT_ID } });
    deleteEvent.mockResolvedValue({ undo: UNDO });
    undoEdit.mockResolvedValue(undefined);
    expect(await createEventAction({ title: "x" })).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      id: EVENT_ID,
      undo: { kind: "delete", eventId: EVENT_ID },
    });
    expect(await deleteEventAction({ target: UPDATE.target })).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      undo: UNDO,
    });
    expect(await undoEventAction(UNDO)).toEqual({ ok: true, savedAt: expect.any(Number) });
    expect(undoEdit).toHaveBeenCalledWith(ACTOR, UNDO, fakeDeps);
    expect(revalidatePath).toHaveBeenCalledTimes(3);
  });

  it("a failure returns ok: false and logs ids and the code only", async () => {
    updateEvent.mockRejectedValue(new DomainError("not_found", "Secret plans not found"));
    expect(await updateEventAction(UPDATE)).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("events.update_failed", {
      userId: ACTOR.userId,
      eventId: EVENT_ID,
      code: "not_found",
    });
    const logged = warn.mock.calls[0]![1] as object;
    expect(Object.keys(logged).sort()).toEqual(["code", "eventId", "userId"]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Secret");
  });

  it("an unexpected error logs 'unexpected'; a ref that isn't an id is never logged", async () => {
    createEvent.mockRejectedValue(new Error("boom: Secret plans"));
    expect(await createEventAction({ title: "Secret plans" })).toEqual({ ok: false });
    expect(warn).toHaveBeenLastCalledWith("events.create_failed", {
      userId: ACTOR.userId,
      code: "unexpected",
    });

    deleteEvent.mockRejectedValue(new DomainError("validation_failed", "bad"));
    await deleteEventAction({ target: { kind: "event", id: "Secret plans" } });
    expect(warn).toHaveBeenLastCalledWith("events.delete_failed", {
      userId: ACTOR.userId,
      code: "validation_failed",
    });
  });

  it("logs the series id of an occurrence and the event id of an undo", async () => {
    deleteEvent.mockRejectedValue(new DomainError("not_found", "x"));
    await deleteEventAction({
      target: { kind: "occurrence", seriesId: EVENT_ID, originalStart: "2026-12-08" },
    });
    expect(warn).toHaveBeenLastCalledWith("events.delete_failed", {
      userId: ACTOR.userId,
      eventId: EVENT_ID,
      code: "not_found",
    });
    undoEdit.mockRejectedValue(new DomainError("not_found", "x"));
    await undoEventAction(UNDO);
    expect(warn).toHaveBeenLastCalledWith("events.undo_failed", {
      userId: ACTOR.userId,
      eventId: EVENT_ID,
      code: "not_found",
    });
  });

  it("signed out: ok false, logged without a user", async () => {
    getActor.mockResolvedValue(null);
    updateEvent.mockRejectedValue(new DomainError("unauthenticated", "Sign in"));
    expect(await updateEventAction(UPDATE)).toEqual({ ok: false });
    expect(warn).toHaveBeenCalledWith("events.update_failed", {
      userId: undefined,
      eventId: EVENT_ID,
      code: "unauthenticated",
    });
  });

  it("answer area: passes the input through, refreshes, and logs only the event id and code", async () => {
    const answer = { eventId: EVENT_ID, lifeAreaId: null, alsoLifeAreaId: null };
    answerArea.mockResolvedValue({ updated: 3 });
    expect(await answerAreaAction(answer)).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      updated: 3,
    });
    expect(answerArea).toHaveBeenCalledWith(ACTOR, answer, fakeDeps);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");

    answerArea.mockRejectedValue(new DomainError("not_found", "x"));
    expect(await answerAreaAction(answer)).toEqual({ ok: false });
    expect(warn).toHaveBeenLastCalledWith("events.answer_area_failed", {
      userId: ACTOR.userId,
      eventId: EVENT_ID,
      code: "not_found",
    });
  });
});
