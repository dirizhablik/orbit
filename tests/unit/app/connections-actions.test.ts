import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { DomainError } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidatePath(path) }));

const ACTOR = { userId: "11111111-1111-4111-8111-111111111111" };
const getActor = vi.fn();
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: () => getActor() }));

const warn = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({ logger: () => ({ warn }) }));

const fakeDeps = { marker: "deps" };
const integrationDeps = vi.fn();
vi.mock("@/app/(app)/data", () => ({ integrationDeps: () => integrationDeps() }));

const connectCanvas = vi.fn();
const setCalendarSources = vi.fn();
vi.mock("@/modules/integrations/application/connect", () => ({
  connectCanvas: (...args: unknown[]) => connectCanvas(...args),
  setCalendarSources: (...args: unknown[]) => setCalendarSources(...args),
}));
const disconnect = vi.fn();
vi.mock("@/modules/integrations/application/disconnect", () => ({
  disconnect: (...args: unknown[]) => disconnect(...args),
}));
const syncNow = vi.fn();
vi.mock("@/modules/integrations/application/sync", () => ({
  syncNow: (...args: unknown[]) => syncNow(...args),
}));

import {
  connectCanvasAction,
  disconnectAction,
  saveCalendarSourcesAction,
  syncNowAction,
} from "@/app/(app)/settings/connections-actions";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const FEED = "https://school.instructure.com/feeds/calendars/user_secret.ics";

beforeEach(() => {
  vi.resetAllMocks();
  getActor.mockResolvedValue(ACTOR);
  integrationDeps.mockResolvedValue(fakeDeps);
});

describe("connections actions", () => {
  it("signed out: returns a message without touching data", async () => {
    getActor.mockResolvedValue(null);
    const results = await Promise.all([
      connectCanvasAction(form({ url: FEED })),
      disconnectAction(form({ provider: "google" })),
      syncNowAction(),
      saveCalendarSourcesAction(form({ sources: "[]" })),
    ]);
    for (const result of results)
      expect(result).toEqual({ ok: false, message: expect.any(String) });
    expect(integrationDeps).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("connects Canvas and refreshes the panel", async () => {
    expect(await connectCanvasAction(form({ url: ` ${FEED} ` }))).toEqual({ ok: true });
    expect(connectCanvas).toHaveBeenCalledWith(ACTOR, FEED, fakeDeps, expect.any(String));
    expect(revalidatePath).toHaveBeenCalledWith("/settings/connections");
  });

  it("maps provider codes and never returns raw messages or logs the URL", async () => {
    connectCanvas.mockRejectedValue(new IntegrationError("canvas_blocked_address"));
    expect(await connectCanvasAction(form({ url: FEED }))).toEqual({
      ok: false,
      message: "Orbit can't use that link.",
    });
    expect(warn).toHaveBeenCalledWith("connections.connect_canvas_failed", {
      userId: ACTOR.userId,
      code: "canvas_blocked_address",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("instructure");
  });

  it("refreshes the panel even when the use case fails after writing", async () => {
    // e.g. the picker's choices are saved, then the re-sync throws
    setCalendarSources.mockRejectedValue(new DomainError("storage_failed", "sync failed"));
    const result = await saveCalendarSourcesAction(form({ sources: "[]" }));
    expect(result.ok).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith("/settings/connections");
  });

  it("a malformed feed link maps to the Canvas copy", async () => {
    connectCanvas.mockRejectedValue(new IntegrationError("canvas_not_a_feed"));
    const result = await connectCanvasAction(form({ url: "https://example.com/x" }));
    expect(result).toEqual({ ok: false, message: expect.stringMatching(/^That isn't a Canvas/) });
    expect(await connectCanvasAction(form({}))).toEqual(result);
  });

  it("an unexpected error maps to the fallback, not its message", async () => {
    syncNow.mockRejectedValue(new Error(`fetch ${FEED} failed`));
    const result = await syncNowAction();
    expect(result).toEqual({
      ok: false,
      message: "Something went wrong syncing. Orbit will try again.",
    });
  });

  it("sync now logs a connection that failed to sync, by id and code only", async () => {
    syncNow.mockImplementation(async (_a, _d, _n, log: (fields: object) => void) => {
      log({ connectionId: "c-1", code: "storage_failed" });
      return { changed: false };
    });
    expect(await syncNowAction()).toEqual({ ok: true });
    expect(warn).toHaveBeenCalledWith("integrations.sync_failed", {
      userId: ACTOR.userId,
      connectionId: "c-1",
      code: "storage_failed",
    });
  });

  it("a server without the service key says so, not that the link is wrong", async () => {
    connectCanvas.mockRejectedValue(new IntegrationError("integrations_not_configured"));
    expect(await connectCanvasAction(form({ url: FEED }))).toEqual({
      ok: false,
      message: "Connections aren't set up on this server yet.",
    });
  });

  it("a validation failure other than the feed link doesn't claim the link is wrong", async () => {
    connectCanvas.mockRejectedValue(new DomainError("validation_failed", "something else"));
    const result = await connectCanvasAction(form({ url: FEED }));
    expect(result).toEqual({
      ok: false,
      message: "Something went wrong syncing. Orbit will try again.",
    });
  });

  it("rejects an unknown provider before calling disconnect", async () => {
    const result = await disconnectAction(form({ provider: "outlook" }));
    expect(result.ok).toBe(false);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("disconnects with a code-only revoke log", async () => {
    disconnect.mockImplementation(async (_a, _p, _d, log: (code: string) => void) =>
      log("google_revoke_failed"),
    );
    expect(await disconnectAction(form({ provider: "google" }))).toEqual({ ok: true });
    expect(warn).toHaveBeenCalledWith("integrations.revoke_failed", {
      userId: ACTOR.userId,
      code: "google_revoke_failed",
    });
  });

  it("saves calendar choices parsed from JSON, and rejects bad JSON", async () => {
    const choices = [{ sourceId: "x", included: true, defaultLifeAreaId: null }];
    expect(await saveCalendarSourcesAction(form({ sources: JSON.stringify(choices) }))).toEqual({
      ok: true,
    });
    expect(setCalendarSources).toHaveBeenCalledWith(ACTOR, choices, fakeDeps, expect.any(String));

    expect((await saveCalendarSourcesAction(form({ sources: "{nope" }))).ok).toBe(false);
    expect(setCalendarSources).toHaveBeenCalledTimes(1);
  });
});
