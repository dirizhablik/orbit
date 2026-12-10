import { describe, expect, it } from "vitest";
import {
  createHabit,
  deleteHabit,
  toggleCheckoff,
  updateHabit,
} from "@/modules/habits/application";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import type { UserId } from "@/modules/shared/domain";
import {
  FakeHabitRepository,
  FakeLifeAreaRepository,
  FakeProfileRepository,
  newProfile,
  NOW,
  USER_ID,
} from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "00000000-0000-4000-8000-0000000000ff" as UserId;

async function setup(timeZone = "America/New_York") {
  const areas = new FakeLifeAreaRepository();
  await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
  await areas.insertMany(OTHER, DEFAULT_LIFE_AREAS, NOW);
  const deps = {
    areas,
    habits: new FakeHabitRepository(),
    profiles: new FakeProfileRepository(newProfile({ timeZone: timeZone as never })),
  };
  const area = (await areas.list(USER_ID))[0]!;
  const make = (extra: object = {}) =>
    createHabit(
      actor,
      {
        lifeAreaId: area.id,
        title: " Gym ",
        cadence: { kind: "per_week", times: 3 },
        counting: "both",
        ...extra,
      },
      deps,
      NOW,
    );
  return { deps, area, make };
}

describe("createHabit", () => {
  it("stores a trimmed habit in the user's area", async () => {
    const { make } = await setup();
    expect(await make({ keyword: " " })).toMatchObject({
      title: "Gym",
      keyword: null,
      active: true,
    });
  });

  it("refuses an archived area and someone else's area as not_found", async () => {
    const { deps, area, make } = await setup();
    const theirs = (await deps.areas.list(OTHER))[0]!;
    await expect(make({ lifeAreaId: theirs.id })).rejects.toMatchObject({ code: "not_found" });
    await deps.areas.archive(USER_ID, area.id, NOW);
    await expect(make()).rejects.toMatchObject({ code: "not_found" });
  });

  it("rejects an out-of-range cadence", async () => {
    const { make } = await setup();
    await expect(make({ cadence: { kind: "per_week", times: 0 } })).rejects.toMatchObject({
      code: "validation_failed",
    });
  });
});

describe("update and delete", () => {
  it("updates fields, and another user's habit is not_found", async () => {
    const { deps, make } = await setup();
    const habit = await make();
    await updateHabit(actor, { id: habit.id, title: "Run", active: false, keyword: "" }, deps);
    expect(await deps.habits.get(USER_ID, habit.id)).toMatchObject({ title: "Run", active: false });
    const other: Actor = { kind: "user", userId: OTHER };
    await expect(updateHabit(other, { id: habit.id, title: "X" }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(deleteHabit(other, { id: habit.id }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
    await deleteHabit(actor, { id: habit.id }, deps);
    expect(await deps.habits.list(USER_ID)).toEqual([]);
  });
});

describe("toggleCheckoff", () => {
  const at = Date.parse("2026-03-08T04:30:00Z"); // still Mar 7 in New York

  it("stores today in the profile zone, and a second toggle removes it", async () => {
    const { deps, make } = await setup();
    const habit = await make();
    expect(await toggleCheckoff(actor, { habitId: habit.id }, at, deps)).toEqual({ checked: true });
    expect(await deps.habits.listAllCheckoffs(USER_ID)).toEqual([
      { habitId: habit.id, date: "2026-03-07" },
    ]);
    expect(await toggleCheckoff(actor, { habitId: habit.id }, at, deps)).toEqual({
      checked: false,
    });
    expect(await deps.habits.listAllCheckoffs(USER_ID)).toEqual([]);
  });

  it("refuses an events-only habit", async () => {
    const { deps, make } = await setup();
    const habit = await make({ counting: "events" });
    await expect(toggleCheckoff(actor, { habitId: habit.id }, at, deps)).rejects.toMatchObject({
      code: "validation_failed",
    });
  });

  it("another user's habit is not_found", async () => {
    const { deps, make } = await setup();
    const habit = await make();
    const other: Actor = { kind: "user", userId: OTHER };
    await expect(toggleCheckoff(other, { habitId: habit.id }, at, deps)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
