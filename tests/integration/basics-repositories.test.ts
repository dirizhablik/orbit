import { afterEach, describe, expect, it } from "vitest";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { getRoutine, saveRoutine } from "@/modules/basics/application";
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
