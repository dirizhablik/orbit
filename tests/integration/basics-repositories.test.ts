import { afterEach, describe, expect, it } from "vitest";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import {
  eatMeal,
  getRoutine,
  moveMeal,
  saveRoutine,
  skipMeal,
  undoMeal,
} from "@/modules/basics/application";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import type { UserId } from "@/modules/shared/domain";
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
