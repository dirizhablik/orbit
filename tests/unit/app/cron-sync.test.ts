import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

const env: Record<string, string | undefined> = {};
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));

/** The one cross-owner query: records what it asked for and returns the scripted rows. */
const listing = { rows: [] as Array<{ owner_id: string; id: string }>, calls: [] as unknown[][] };
const adminDb = {
  from: (table: string) => ({
    select: (columns: string) => ({
      in: async (column: string, values: string[]) => {
        listing.calls.push([table, columns, column, values]);
        return { data: listing.rows, error: null };
      },
    }),
  }),
};
vi.mock("@/infrastructure/supabase/admin", () => ({ createAdminSupabase: () => adminDb }));

const fakeDeps = { marker: "deps" };
const integrationDepsFor = vi.fn();
vi.mock("@/app/(app)/data", () => ({
  integrationDepsFor: (...args: unknown[]) => integrationDepsFor(...args),
}));

const syncConnection = vi.fn();
vi.mock("@/modules/integrations/application/sync", () => ({
  syncConnection: (...args: unknown[]) => syncConnection(...args),
}));

const backfillGuesses = vi.fn();
vi.mock("@/modules/area-guess/application/use-cases", () => ({
  backfillGuesses: (...args: unknown[]) => backfillGuesses(...args),
}));

const logError = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({
  logger: () => ({ error: (...args: unknown[]) => logError(...args) }),
}));

import { GET } from "@/app/api/cron/sync/route";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const CONN_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONN_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONN_3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const request = (authorization?: string) =>
  new Request("http://localhost:3000/api/cron/sync", {
    headers: authorization === undefined ? {} : { authorization },
  });

beforeEach(() => {
  env.CRON_SECRET = "cron-secret-1";
  integrationDepsFor.mockReturnValue(fakeDeps);
  syncConnection.mockResolvedValue({ changed: true, failure: null });
  backfillGuesses.mockResolvedValue({ guessed: 0 });
});

afterEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  listing.rows = [];
  listing.calls = [];
  vi.resetAllMocks();
});

describe("GET /api/cron/sync", () => {
  it("rejects a missing or wrong bearer with 401", async () => {
    for (const header of [
      undefined,
      "",
      "Bearer wrong",
      "Bearer cron-secret-2", // same length
      "cron-secret-1",
      "bearer cron-secret-1",
    ]) {
      const res = await GET(request(header));
      expect(res.status, String(header)).toBe(401);
    }
    // A server without a secret accepts nothing, not even an empty bearer.
    delete env.CRON_SECRET;
    expect((await GET(request("Bearer "))).status).toBe(401);
    expect((await GET(request("Bearer undefined"))).status).toBe(401);
    env.CRON_SECRET = "";
    expect((await GET(request("Bearer "))).status).toBe(401);

    expect(listing.calls).toEqual([]);
    expect(syncConnection).not.toHaveBeenCalled();
  });

  it("syncs every active connection and reports counts", async () => {
    listing.rows = [
      { owner_id: OWNER_A, id: CONN_1 },
      { owner_id: OWNER_B, id: CONN_2 },
    ];
    const res = await GET(request("Bearer cron-secret-1"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ synced: 2, failed: 0 });
    expect(listing.calls).toEqual([["connections", "owner_id, id", "status", ["active", "error"]]]);
    expect(integrationDepsFor).toHaveBeenCalledWith(adminDb);
    expect(syncConnection.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      [OWNER_A, CONN_1, fakeDeps],
      [OWNER_B, CONN_2, fakeDeps],
    ]);
    expect(syncConnection.mock.calls[0]![3]).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
  });

  it("one failing connection does not stop the rest", async () => {
    listing.rows = [
      { owner_id: OWNER_A, id: CONN_1 },
      { owner_id: OWNER_A, id: CONN_2 },
      { owner_id: OWNER_B, id: CONN_3 },
    ];
    syncConnection.mockImplementation(async (_owner: string, id: string) => {
      if (id === CONN_2) throw new DomainError("storage_failed", "events upsert failed: 08006");
      return { changed: false, failure: null };
    });

    const res = await GET(request("Bearer cron-secret-1"));

    expect(await res.json()).toEqual({ synced: 2, failed: 1 });
    expect(syncConnection).toHaveBeenCalledTimes(3);
    // Id and code only: never the error message.
    expect(logError).toHaveBeenCalledExactlyOnceWith("integrations.cron_sync_failed", {
      connectionId: CONN_2,
      code: "storage_failed",
    });
  });

  it("a provider failure stored on the connection counts as failed, with id and code logged", async () => {
    listing.rows = [
      { owner_id: OWNER_A, id: CONN_1 },
      { owner_id: OWNER_B, id: CONN_2 },
    ];
    syncConnection.mockImplementation(async (_owner: string, id: string) => ({
      changed: false,
      failure: id === CONN_1 ? "google_reauth" : null,
    }));

    const res = await GET(request("Bearer cron-secret-1"));

    expect(await res.json()).toEqual({ synced: 1, failed: 1 });
    expect(logError).toHaveBeenCalledExactlyOnceWith("integrations.cron_sync_failed", {
      connectionId: CONN_1,
      code: "google_reauth",
    });
  });

  it("then guesses each owner's unguessed events once; a failure is logged with the owner id and code", async () => {
    listing.rows = [
      { owner_id: OWNER_A, id: CONN_1 },
      { owner_id: OWNER_A, id: CONN_2 },
      { owner_id: OWNER_B, id: CONN_3 },
    ];
    backfillGuesses.mockImplementation(async (owner: string) => {
      if (owner === OWNER_A) throw new DomainError("storage_failed", "events read failed: 08006");
      return { guessed: 2 };
    });

    const res = await GET(request("Bearer cron-secret-1"));

    expect(await res.json()).toEqual({ synced: 3, failed: 0 });
    expect(backfillGuesses.mock.calls).toEqual([
      [OWNER_A, fakeDeps],
      [OWNER_B, fakeDeps],
    ]);
    expect(logError).toHaveBeenCalledExactlyOnceWith("area_guess.cron_backfill_failed", {
      userId: OWNER_A,
      code: "storage_failed",
    });
  });
});
