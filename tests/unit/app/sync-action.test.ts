import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));

const ACTOR = { kind: "user", userId: "11111111-1111-4111-8111-111111111111" };
const getActor = vi.fn();
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: () => getActor() }));

const warn = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({ logger: () => ({ warn }) }));

const appDeps = { marker: "app" };
const integrationDeps = { marker: "integrations" };
const integrationDepsIfConfigured = vi.fn();
vi.mock("@/app/(app)/data", () => ({
  deps: async () => appDeps,
  integrationDepsIfConfigured: () => integrationDepsIfConfigured(),
}));

const syncIfStale = vi.fn();
vi.mock("@/modules/integrations/application/sync", () => ({
  syncIfStale: (...args: unknown[]) => syncIfStale(...args),
}));

const backfillGuesses = vi.fn();
vi.mock("@/modules/area-guess/application/use-cases", () => ({
  backfillGuesses: (...args: unknown[]) => backfillGuesses(...args),
}));

import { syncIfStaleAction } from "@/app/(app)/sync-action";

beforeEach(() => {
  vi.resetAllMocks();
  getActor.mockResolvedValue(ACTOR);
  integrationDepsIfConfigured.mockResolvedValue(integrationDeps);
  syncIfStale.mockResolvedValue({ changed: false });
  backfillGuesses.mockResolvedValue({ guessed: 0 });
});

describe("syncIfStaleAction", () => {
  it("after the sync, guesses the user's unguessed events; guesses are told apart from changes", async () => {
    backfillGuesses.mockResolvedValue({ guessed: 2 });
    expect(await syncIfStaleAction()).toEqual({ changed: false, guessed: true });
    expect(syncIfStale.mock.calls[0]![0]).toBe(ACTOR);
    expect(backfillGuesses).toHaveBeenCalledWith(ACTOR.userId, appDeps);
  });

  it("guesses even on a server without integrations", async () => {
    integrationDepsIfConfigured.mockResolvedValue(null);
    expect(await syncIfStaleAction()).toEqual({ changed: false, guessed: false });
    expect(syncIfStale).not.toHaveBeenCalled();
    expect(backfillGuesses).toHaveBeenCalledOnce();
  });

  it("a failed backfill never fails the open: the sync's answer stands and the code is logged", async () => {
    syncIfStale.mockResolvedValue({ changed: true });
    backfillGuesses.mockRejectedValue(new DomainError("storage_failed", "events read failed"));
    expect(await syncIfStaleAction()).toEqual({ changed: true, guessed: false });
    expect(warn).toHaveBeenCalledExactlyOnceWith("area_guess.backfill_failed", {
      userId: ACTOR.userId,
      code: "storage_failed",
    });
  });

  it("signed out without integrations: nothing to guess", async () => {
    getActor.mockResolvedValue(null);
    integrationDepsIfConfigured.mockResolvedValue(null);
    expect(await syncIfStaleAction()).toEqual({ changed: false, guessed: false });
    expect(backfillGuesses).not.toHaveBeenCalled();
  });
});
