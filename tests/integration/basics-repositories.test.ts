import { afterEach, describe, expect, it } from "vitest";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import {
  dismissedNotices,
  dismissNotice,
  eatMeal,
  getRoutine,
  logSuggestion,
  moveMeal,
  moveSleep,
  resetSleep,
  saveRoutine,
  skipMeal,
  undoMeal,
  undoSleep,
} from "@/modules/basics/application";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { updateProfile } from "@/modules/profile/application/use-cases";
import type { LocalDate, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});

async function setup(label: string) {
  const user = await createTestUser(label);
  created.push(user.id);
  return {
    actor: { kind: "user" as const, userId: user.id as UserId },
    deps: { basics: new SupabaseBasicsRepository(user.client) },
  };
}

describe("routine", () => {
  it("is the defaults when nothing was saved", async () => {
    const a = await setup("rt-a");
    expect(await getRoutine(a.actor, a.deps)).toEqual(DEFAULT_ROUTINE);
  });

  it("returns what was saved, replacing an earlier save", async () => {
    const a = await setup("rt-b");
    await saveRoutine(a.actor, DEFAULT_ROUTINE, a.deps);
    const next = { ...DEFAULT_ROUTINE, up: 420, bed: 30, protectMeals: false };
    await saveRoutine(a.actor, next, a.deps);
    expect(await getRoutine(a.actor, a.deps)).toEqual(next);
  });

  it("never shows another user's routine", async () => {
    const a = await setup("rt-c");
    const b = await setup("rt-d");
    await saveRoutine(a.actor, { ...DEFAULT_ROUTINE, up: 360 }, a.deps);
    expect(await getRoutine(b.actor, b.deps)).toEqual(DEFAULT_ROUTINE);
  });
});

describe("meal overrides", () => {
  const key = { date: "2026-12-09", meal: "lunch" } as const;
  const list = (a: Awaited<ReturnType<typeof setup>>) =>
    a.deps.basics.overrides.list(a.actor.userId, {
      from: "2026-12-09" as never,
      to: "2026-12-10" as never,
    });

  it("moves, then undo leaves no row", async () => {
    const a = await setup("ov-a");
    const { undo } = await moveMeal(a.actor, { ...key, minute: 805 }, a.deps);
    expect(await list(a)).toEqual([{ ...key, skipped: false, movedMinute: 805 }]);
    await undoMeal(a.actor, undo, a.deps);
    expect(await list(a)).toEqual([]);
  });

  it("skipping a moved row keeps the move, and undo restores the moved row", async () => {
    const a = await setup("ov-b");
    await moveMeal(a.actor, { ...key, minute: 805 }, a.deps);
    const { undo } = await skipMeal(a.actor, key, a.deps);
    expect(await list(a)).toEqual([{ ...key, skipped: true, movedMinute: 805 }]);
    await undoMeal(a.actor, undo, a.deps);
    expect(await list(a)).toEqual([{ ...key, skipped: false, movedMinute: 805 }]);
  });

  it("ate it on a skipped, moved meal clears the skip and keeps the move", async () => {
    const a = await setup("ov-e");
    await moveMeal(a.actor, { ...key, minute: 805 }, a.deps);
    await skipMeal(a.actor, key, a.deps);
    await eatMeal(a.actor, key, a.deps);
    expect(await list(a)).toEqual([{ ...key, skipped: false, movedMinute: 805 }]);
  });

  it("does not let another user clear or restore over someone's override", async () => {
    const a = await setup("ov-c");
    const b = await setup("ov-d");
    await skipMeal(a.actor, key, a.deps);
    await eatMeal(b.actor, key, b.deps);
    await undoMeal(b.actor, { ...key, previous: null }, b.deps);
    expect(await list(a)).toEqual([{ ...key, skipped: true, movedMinute: null }]);
    expect(await list(b)).toEqual([]);
  });
});

describe("notices", () => {
  async function withNotices(label: string) {
    const user = await createTestUser(label);
    created.push(user.id);
    return {
      actor: { kind: "user" as const, userId: user.id as UserId },
      client: user.client,
      deps: {
        basics: new SupabaseBasicsRepository(user.client),
        areas: new SupabaseLifeAreaRepository(user.client),
        profiles: new SupabaseProfileRepository(user.client),
      },
    };
  }
  const area = (owner_id: string) => ({
    owner_id,
    name: "School",
    kind: "academics",
    color: "#4f46e5",
    weight: 5,
    sort_order: 0,
  });

  it("a dismissal hides only that day's notice", async () => {
    const a = await withNotices("nd-a");
    const b = await withNotices("nd-b");
    const id = "no_time:2026-12-09:lunch";
    await dismissNotice(a.actor, { id, date: "2026-12-09" }, a.deps);
    await dismissNotice(a.actor, { id, date: "2026-12-09" }, a.deps); // twice is fine
    expect(await dismissedNotices(a.actor, "2026-12-09" as LocalDate, a.deps)).toEqual([id]);
    expect(await dismissedNotices(a.actor, "2026-12-10" as LocalDate, a.deps)).toEqual([]);
    expect(await dismissedNotices(b.actor, "2026-12-09" as LocalDate, b.deps)).toEqual([]);
  });

  it("logs kind, area, weekday, hour and date in the profile zone, and never a title", async () => {
    const a = await withNotices("sl-a");
    await updateProfile(a.actor, { timeZone: "America/New_York" }, a.deps);
    const { data: made } = await a.client.from("life_areas").insert(area(a.actor.userId)).select();
    const areaId = made![0]!.id;
    // DST day: 07:30Z is 3:30am EDT, just after the 2am gap (a fixed EST offset would say 2am).
    // 2026-03-09T03:30Z is Monday in UTC but still Sunday, 11:30pm, in New York.
    await logSuggestion(
      a.actor,
      { kind: "snack", areaId, at: "2026-03-08T07:30:00.000Z", outcome: "accepted" },
      a.deps,
    );
    await logSuggestion(
      a.actor,
      { kind: "end_late", areaId: null, at: "2026-03-09T03:30:00.000Z", outcome: "dismissed" },
      a.deps,
    );
    const { data: rows, error } = await a.client
      .from("suggestion_log")
      .select("*")
      .order("created_at");
    expect(error).toBeNull();
    expect(rows!.map((r) => Object.keys(r).sort())[0]).toEqual([
      "created_at",
      "date",
      "hour",
      "id",
      "kind",
      "life_area_id",
      "outcome",
      "owner_id",
      "weekday",
    ]);
    expect(
      rows!.map(({ kind, life_area_id, weekday, hour, date, outcome }) => ({
        kind,
        life_area_id,
        weekday,
        hour,
        date,
        outcome,
      })),
    ).toEqual([
      {
        kind: "snack",
        life_area_id: areaId,
        weekday: 0,
        hour: 3,
        date: "2026-03-08",
        outcome: "accepted",
      },
      {
        kind: "end_late",
        life_area_id: null,
        weekday: 0,
        hour: 23,
        date: "2026-03-08",
        outcome: "dismissed",
      },
    ]);
  });

  it("refuses a log for another user's area", async () => {
    const a = await withNotices("sl-b");
    const b = await withNotices("sl-c");
    const { data: made } = await b.client.from("life_areas").insert(area(b.actor.userId)).select();
    await expect(
      logSuggestion(
        a.actor,
        {
          kind: "meal_fix",
          areaId: made![0]!.id,
          at: "2026-12-09T17:00:00.000Z",
          outcome: "accepted",
        },
        a.deps,
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    const { data: rows } = await a.client.from("suggestion_log").select("id");
    expect(rows).toEqual([]);
  });
});

describe("sleep overrides", () => {
  const night = "2026-12-09" as LocalDate;
  const range = { from: "2026-12-08" as LocalDate, to: "2026-12-10" as LocalDate };

  it("round-trips set, list, listAll and clear", async () => {
    const a = await setup("sl-a");
    const repo = a.deps.basics.sleep;
    await moveSleep(a.actor, { night, bed: 60, wake: 540 }, a.deps);
    await moveSleep(a.actor, { night, bed: 90, wake: 600 }, a.deps); // replaces, one row per night
    expect(await repo.list(a.actor.userId, range)).toEqual([{ night, bed: 90, wake: 600 }]);
    expect(await repo.list(a.actor.userId, { from: night, to: night })).toEqual([]);
    expect(await repo.listAll(a.actor.userId)).toEqual([{ night, bed: 90, wake: 600 }]);
    await resetSleep(a.actor, { night }, a.deps);
    expect(await repo.listAll(a.actor.userId)).toEqual([]);
  });

  it("move then undo leaves no row; a refused move stores nothing", async () => {
    const a = await setup("sl-b");
    const { undo } = await moveSleep(a.actor, { night, bed: 60, wake: 540 }, a.deps);
    await undoSleep(a.actor, undo, a.deps);
    await expect(moveSleep(a.actor, { night, bed: 61, wake: 540 }, a.deps)).rejects.toMatchObject({
      code: "validation_failed",
    });
    expect(await a.deps.basics.sleep.listAll(a.actor.userId)).toEqual([]);
  });

  it("another user cannot read, reset or undo over a night", async () => {
    const a = await setup("sl-c");
    const b = await setup("sl-d");
    await moveSleep(a.actor, { night, bed: 60, wake: 540 }, a.deps);
    expect(await b.deps.basics.sleep.list(b.actor.userId, range)).toEqual([]);
    await resetSleep(b.actor, { night }, b.deps);
    await undoSleep(b.actor, { night, previous: null }, b.deps);
    expect(await a.deps.basics.sleep.listAll(a.actor.userId)).toEqual([
      { night, bed: 60, wake: 540 },
    ]);
  });
});
