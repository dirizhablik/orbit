import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseImportRepository } from "@/infrastructure/db/import-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { exportAccountData } from "@/modules/profile/application/account-use-cases";
import { InstantSchema, UserIdSchema, type LocalDate, type UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

describe("account deletion", () => {
  beforeAll(() => {
    // Point the app's server env at local Supabase.
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
  });

  it("after deletion the old session reads nothing", async () => {
    const a = await createTestUser("del");
    await adminClient().from("life_areas").insert({
      owner_id: a.id,
      name: "Health",
      kind: "fitness",
      color: "#112233",
      weight: 5,
      sort_order: 0,
    });
    expect((await a.client.from("profiles").select("id")).data).toHaveLength(1);
    expect((await a.client.from("life_areas").select("id")).data).toHaveLength(1);

    await new SupabaseAccountDeleter().deleteUser(UserIdSchema.parse(a.id));

    for (const table of ["profiles", "life_areas"] as const) {
      const { data } = await a.client.from(table).select("*");
      expect(data).toEqual([]);
    }
    expect((await a.client.auth.getUser()).error).not.toBeNull();
  });
});

describe("account export of autopilot data", () => {
  const created: string[] = [];
  afterAll(async () => {
    await Promise.all(created.map((id) => adminClient().auth.admin.deleteUser(id)));
  });

  /** One of every Stage 5 row for `label`'s user, through the repositories. */
  async function seedAutopilot(label: string) {
    const user = await createTestUser(label);
    created.push(user.id);
    const userId = user.id as UserId;
    const basics = new SupabaseBasicsRepository(user.client);
    const places = new SupabasePlaceRepository(user.client);
    await basics.routine.save(userId, { ...DEFAULT_ROUTINE, up: 420 });
    await places.setHome(userId, { name: `${label} Home`, address: "1 Main St" });
    await places.upsertSeen(userId, [{ key: `${label} hall`, name: `${label} Hall` }]);
    const [a, b] = (await places.list(userId)).map((p) => p.id).sort();
    await places.setWalk(userId, a!, b!, 9, "you");
    await basics.overrides.set(userId, {
      date: "2026-12-09" as LocalDate,
      meal: "lunch",
      skipped: true,
      movedMinute: null,
    });
    await basics.dismissals.add(userId, `${label}-notice`, "2026-12-09" as LocalDate);
    await basics.log.add(userId, {
      kind: "snack",
      lifeAreaId: null,
      weekday: 3,
      hour: 15,
      date: "2026-12-09" as LocalDate,
      outcome: "accepted",
    });
    return { user, userId, basics, places };
  }

  it("holds the six new collections, for the user only", async () => {
    const [a] = [await seedAutopilot("exp-a"), await seedAutopilot("exp-b")];
    // Under the user's own client RLS also hides B; the export must not depend on it alone.
    const db = adminClient();
    const result = await exportAccountData(
      { kind: "user", userId: a.userId },
      {
        profiles: new SupabaseProfileRepository(a.user.client),
        areas: new SupabaseLifeAreaRepository(a.user.client),
        basics: new SupabaseBasicsRepository(db),
        places: new SupabasePlaceRepository(db),
        connections: new SupabaseConnectionRepository(a.user.client),
        sources: new SupabaseCalendarSourceRepository(a.user.client),
        items: new SupabaseSyncedItemRepository(a.user.client),
        events: new SupabaseEventRepository(a.user.client),
        imports: new SupabaseImportRepository(a.user.client),
      },
      InstantSchema.parse("2026-12-09T12:00:00.000Z"),
    );

    expect(result.routine).toMatchObject({ up: 420 });
    expect(result.places.map((p) => p.name).sort()).toEqual(["exp-a Hall", "exp-a Home"]);
    expect(result.placeWalks).toMatchObject([{ minutes: 9, source: "you" }]);
    expect(result.basicOverrides).toEqual([
      { date: "2026-12-09", meal: "lunch", skipped: true, movedMinute: null },
    ]);
    expect(result.noticeDismissals).toEqual([{ noticeId: "exp-a-notice", date: "2026-12-09" }]);
    expect(result.suggestionLog).toEqual([
      {
        kind: "snack",
        lifeAreaId: null,
        weekday: 3,
        hour: 15,
        date: "2026-12-09",
        outcome: "accepted",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("exp-b");
  });
});
