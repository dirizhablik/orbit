import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/infrastructure/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("@/infrastructure/auth/get-actor", () => ({
  getActor: async () => ({ kind: "user", userId: "u1" }),
}));
vi.mock("@/infrastructure/db/place-repository", () => ({
  SupabasePlaceRepository: class {
    list = async () => [];
    upsertSeen = async () => {
      if (failPlaces) throw new Error("storage down");
    };
  },
}));
vi.mock("@/infrastructure/logging/server-logger", () => ({ logger: () => ({ warn: vi.fn() }) }));
let failPlaces = false;

const getCalendar = vi.fn();
vi.mock("@/modules/integrations/application/views", () => ({
  getCalendar: (...args: unknown[]) => getCalendar(...args),
  getConnectionsView: vi.fn(),
}));

import { loadCalendar } from "@/app/(app)/data";
import type { Instant, LocalDate } from "@/modules/shared/domain";

afterEach(() => {
  vi.useRealTimers();
  failPlaces = false;
});

describe("loadCalendar", () => {
  it("stamps the days with the server's time before the read, not after", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000 });
    getCalendar.mockImplementation(async () => {
      vi.setSystemTime(2_000); // the read takes a second; a save in it may be missing
      return { days: [] };
    });
    const range = { from: "2026-12-08" as LocalDate, to: "2026-12-09" as LocalDate };
    const view = await loadCalendar(range, "2026-12-08T13:00:00Z" as Instant);
    expect(view).toEqual({ days: [], asOf: 1_000 });
  });

  it("still returns the calendar when remembering places fails", async () => {
    failPlaces = true;
    const day = { timed: [{ busy: true, timing: { kind: "timed" }, location: "Alpha" }] };
    getCalendar.mockResolvedValue({ days: [day] });
    const range = { from: "2026-12-08" as LocalDate, to: "2026-12-09" as LocalDate };
    const view = await loadCalendar(range, "2026-12-08T13:00:00Z" as Instant);
    expect(view.days).toEqual([day]);
  });
});
