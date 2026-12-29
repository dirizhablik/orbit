import { describe, expect, it } from "vitest";
import { countsTowardDay, offAreas, type CalendarItem } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { LifeAreaId, TaskId } from "@/modules/shared/domain";
import { makeArea } from "../fixtures";

const SLEEP = "11111111-1111-4111-8111-111111111111" as LifeAreaId;
const REST = "22222222-2222-4222-8222-222222222222" as LifeAreaId;
const off = new Set([SLEEP]);
const both = new Set([SLEEP, REST]);

const item = (over: Partial<Parameters<typeof countsTowardDay>[0]> = {}) => ({
  kind: "event" as const,
  busy: true,
  lifeAreaId: null,
  alsoLifeAreaIds: [],
  ...over,
});

describe("countsTowardDay", () => {
  it("a free event does not count", () => {
    expect(countsTowardDay(item({ busy: false }), off)).toBe(false);
  });
  it("a busy event with no area counts", () => {
    expect(countsTowardDay(item(), off)).toBe(true);
  });
  it("main off, no also: does not count", () => {
    expect(countsTowardDay(item({ lifeAreaId: SLEEP }), off)).toBe(false);
  });
  it("counts unless every area it has is off", () => {
    expect(countsTowardDay(item({ lifeAreaId: SLEEP, alsoLifeAreaIds: [REST] }), off)).toBe(true);
    expect(countsTowardDay(item({ lifeAreaId: REST, alsoLifeAreaIds: [SLEEP] }), off)).toBe(true);
    expect(countsTowardDay(item({ lifeAreaId: SLEEP, alsoLifeAreaIds: [REST] }), both)).toBe(false);
  });
  it("tasks always count, even in an off area", () => {
    expect(countsTowardDay(item({ kind: "due", lifeAreaId: SLEEP }), off)).toBe(true);
    const task: NonNullable<CalendarItem["task"]> = {
      id: "00000000-0000-4000-8000-000000000001" as TaskId,
      done: false,
      blockStart: null,
      missed: false,
    };
    expect(countsTowardDay(item({ lifeAreaId: SLEEP, task }), off)).toBe(true);
  });
});

describe("offAreas", () => {
  it("collects the ids with counts false", () => {
    const areas: LifeArea[] = [makeArea({ id: SLEEP, counts: false }), makeArea({ id: REST })];
    expect(offAreas(areas)).toEqual(new Set([SLEEP]));
  });
});
