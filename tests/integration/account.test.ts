import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SupabaseAreaExampleRepository } from "@/infrastructure/db/area-example-repository";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseChecklistRepository } from "@/infrastructure/db/checklist-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseHabitRepository } from "@/infrastructure/db/habit-repository";
import { SupabaseAskChatRepository } from "@/infrastructure/db/ask-chat-repository";
import { SupabaseHiddenSuggestionRepository } from "@/infrastructure/db/hidden-suggestion-repository";
import { SupabaseImportRepository } from "@/infrastructure/db/import-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { AREA_PALETTE } from "@/modules/life-areas/domain";
import { exportAccountData } from "@/modules/profile/application/account-use-cases";
import {
  InstantSchema,
  UserIdSchema,
  type Instant,
  type LocalDate,
  type UserId,
} from "@/modules/shared/domain";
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
    await basics.sleep.set(userId, { night: "2026-12-09" as LocalDate, bed: 60, wake: 540 });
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
        habits: new SupabaseHabitRepository(db),
        people: new SupabasePeopleRepository(db),
        checklist: new SupabaseChecklistRepository(db),
        hidden: new SupabaseHiddenSuggestionRepository(db),
        chat: new SupabaseAskChatRepository(db),
        examples: new SupabaseAreaExampleRepository(db),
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
    expect(result.sleepOverrides).toEqual([{ night: "2026-12-09", bed: 60, wake: 540 }]);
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

    await new SupabaseAccountDeleter().deleteUser(a.userId);
    const { count, error } = await db
      .from("sleep_overrides")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", a.userId);
    expect(error).toBeNull();
    expect(count).toBe(0);
  });
});

describe("account export and deletion of areas data", () => {
  const created: string[] = [];
  afterAll(async () => {
    await Promise.all(created.map((id) => adminClient().auth.admin.deleteUser(id)));
  });
  const at = "2026-12-01T12:00:00Z" as Instant;

  /** One of every Stage 6a row for `label`'s user, through the repositories. */
  async function seedAreas(label: string) {
    const user = await createTestUser(label);
    created.push(user.id);
    const userId = user.id as UserId;
    const area = await new SupabaseLifeAreaRepository(user.client).insert(
      userId,
      { name: `${label} area`, color: AREA_PALETTE[1]!, kind: "custom", weight: 5, sortOrder: 0 },
      at,
    );
    const habits = new SupabaseHabitRepository(user.client);
    const habit = await habits.insert(
      userId,
      {
        lifeAreaId: area.id,
        title: `${label} habit`,
        cadence: { kind: "per_week", times: 3 },
        counting: "checkoff",
        keyword: null,
        active: true,
      },
      at,
    );
    await habits.addCheckoff(userId, habit.id, "2026-12-02" as LocalDate);
    await new SupabasePeopleRepository(user.client).insert(
      userId,
      { lifeAreaId: area.id, name: `${label} person`, everyDays: 14, lastSeenOn: null },
      at,
    );
    await new SupabaseChecklistRepository(user.client).insert(
      userId,
      { lifeAreaId: area.id, text: `${label} item`, done: false, sortOrder: 0 },
      at,
    );
    await new SupabaseHiddenSuggestionRepository(user.client).add(userId, `${label}-key`);
    await new SupabaseAskChatRepository(user.client).add(userId, {
      question: `${label} question`,
      answer: {
        ai: false,
        lines: ["ok"],
        note: null,
        asks: false,
        plans: [{ name: null, cards: [], misfits: [] }],
      },
      createdAt: InstantSchema.parse("2026-12-09T10:00:00.000Z"),
    });
    await new SupabaseAreaExampleRepository(user.client).upsert(userId, {
      title: `${label} example`,
      lifeAreaId: area.id,
      alsoLifeAreaIds: [],
      vector: Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)),
    });
    return { user, userId, habit, areaId: area.id };
  }

  it("holds the six new collections for the user only; deletion leaves none of them", async () => {
    const [a] = [await seedAreas("six-a"), await seedAreas("six-b")];
    // The admin client bypasses RLS: the export must filter by owner itself.
    const db = adminClient();
    const result = await exportAccountData(
      { kind: "user", userId: a.userId },
      {
        profiles: new SupabaseProfileRepository(a.user.client),
        areas: new SupabaseLifeAreaRepository(a.user.client),
        basics: new SupabaseBasicsRepository(a.user.client),
        places: new SupabasePlaceRepository(a.user.client),
        habits: new SupabaseHabitRepository(db),
        people: new SupabasePeopleRepository(db),
        checklist: new SupabaseChecklistRepository(db),
        hidden: new SupabaseHiddenSuggestionRepository(db),
        chat: new SupabaseAskChatRepository(db),
        examples: new SupabaseAreaExampleRepository(db),
        connections: new SupabaseConnectionRepository(a.user.client),
        sources: new SupabaseCalendarSourceRepository(a.user.client),
        items: new SupabaseSyncedItemRepository(a.user.client),
        events: new SupabaseEventRepository(a.user.client),
        imports: new SupabaseImportRepository(a.user.client),
      },
      InstantSchema.parse("2026-12-09T12:00:00.000Z"),
    );

    expect(result.habits).toMatchObject([
      { title: "six-a habit", cadence: { kind: "per_week", times: 3 } },
    ]);
    expect(result.habitCheckoffs).toEqual([{ habitId: a.habit.id, date: "2026-12-02" }]);
    expect(result.people).toMatchObject([{ name: "six-a person", everyDays: 14 }]);
    expect(result.checklistItems).toMatchObject([{ text: "six-a item", done: false }]);
    expect(result.hiddenSuggestions).toMatchObject([{ key: "six-a-key" }]);
    expect(result.areaExamples).toEqual([
      { title: "six-a example", lifeAreaId: a.areaId, alsoLifeAreaIds: [] },
    ]);
    expect(result.askChat).toMatchObject([{ question: "six-a question" }]);
    expect(JSON.stringify(result)).not.toContain("six-b");
    expect(JSON.stringify(result.areaExamples)).not.toContain("vector");
    expect(result.lifeAreas.length).toBeGreaterThan(0);
    expect(result.lifeAreas.every((l) => l.counts === true)).toBe(true);

    await new SupabaseAccountDeleter().deleteUser(a.userId);
    const tables = [
      "habits",
      "habit_checkoffs",
      "people",
      "checklist_items",
      "hidden_suggestions",
      "area_examples",
      "ask_turns",
    ] as const;
    for (const table of tables) {
      const { count, error } = await db
        .from(table)
        .select("*", { count: "exact", head: true })
        .eq("owner_id", a.userId);
      expect(error).toBeNull();
      expect(count, table).toBe(0);
    }
  });

  it("the export lists each event's and each example's extras", async () => {
    const a = await seedAreas("ext-a");
    const db = adminClient();
    const extra = await new SupabaseLifeAreaRepository(a.user.client).insert(
      a.userId,
      { name: "ext-a other", color: AREA_PALETTE[2]!, kind: "custom", weight: 5, sortOrder: 1 },
      InstantSchema.parse("2026-12-09T12:00:00.000Z"),
    );
    const event = await db
      .from("events")
      .insert({
        owner_id: a.userId,
        life_area_id: a.areaId,
        title: "ext-a event",
        start_at: "2026-12-10T15:00:00Z",
        end_at: "2026-12-10T16:00:00Z",
        time_zone: "America/New_York",
      })
      .select("id")
      .single();
    expect(event.error).toBeNull();
    const rows = await db.from("event_extra_areas").insert({
      owner_id: a.userId,
      event_id: event.data!.id,
      life_area_id: extra.id,
    });
    expect(rows.error).toBeNull();
    await new SupabaseAreaExampleRepository(a.user.client).upsert(a.userId, {
      title: "ext-a example",
      lifeAreaId: a.areaId,
      alsoLifeAreaIds: [extra.id],
      vector: Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)),
    });
    const result = await exportAccountData(
      { kind: "user", userId: a.userId },
      {
        profiles: new SupabaseProfileRepository(a.user.client),
        areas: new SupabaseLifeAreaRepository(a.user.client),
        basics: new SupabaseBasicsRepository(a.user.client),
        places: new SupabasePlaceRepository(a.user.client),
        habits: new SupabaseHabitRepository(db),
        people: new SupabasePeopleRepository(db),
        checklist: new SupabaseChecklistRepository(db),
        hidden: new SupabaseHiddenSuggestionRepository(db),
        chat: new SupabaseAskChatRepository(db),
        examples: new SupabaseAreaExampleRepository(db),
        connections: new SupabaseConnectionRepository(a.user.client),
        sources: new SupabaseCalendarSourceRepository(a.user.client),
        items: new SupabaseSyncedItemRepository(a.user.client),
        events: new SupabaseEventRepository(a.user.client),
        imports: new SupabaseImportRepository(a.user.client),
      },
      InstantSchema.parse("2026-12-09T12:00:00.000Z"),
    );
    expect(result.events).toMatchObject([{ title: "ext-a event", alsoLifeAreaIds: [extra.id] }]);
    expect(result.areaExamples.find((e) => e.title === "ext-a example")).toMatchObject({
      alsoLifeAreaIds: [extra.id],
    });
  });
});
