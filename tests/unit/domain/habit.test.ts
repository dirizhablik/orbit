import { describe, expect, it } from "vitest";
import {
  cadenceText,
  expectedGapDays,
  HabitCadenceSchema,
  HabitSchema,
  weekTarget,
  type HabitCadence,
} from "@/modules/habits/domain";

const week = (times: number): HabitCadence => ({ kind: "per_week", times });
const every = (days: number): HabitCadence => ({ kind: "every_days", days });

describe("cadenceText", () => {
  it.each([
    [week(1), "Once a week"],
    [week(2), "Twice a week"],
    [week(3), "3 times a week"],
    [every(1), "Every day"],
    [every(7), "Every week"],
    [every(14), "Every 2 weeks"],
    [every(10), "Every 10 days"],
  ])("%j reads %s", (cadence, text) => {
    expect(cadenceText(cadence)).toBe(text);
  });
});

describe("cadence maths", () => {
  it("week target", () => {
    expect(weekTarget(week(3))).toBe(3);
    expect(weekTarget(every(14))).toBe(1);
    expect(weekTarget(every(3))).toBe(3);
  });
  it("expected gap", () => {
    expect(expectedGapDays(week(3))).toBeCloseTo(7 / 3);
    expect(expectedGapDays(every(10))).toBe(10);
  });
});

describe("habit schema", () => {
  const habit = {
    id: "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b",
    lifeAreaId: "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d",
    title: "Gym",
    cadence: week(3),
    counting: "both",
    keyword: null,
    active: true,
    createdAt: "2026-01-01T00:00:00Z",
  };

  it("rejects out-of-range cadences and an empty title", () => {
    expect(HabitCadenceSchema.safeParse(week(0)).success).toBe(false);
    expect(HabitCadenceSchema.safeParse(week(15)).success).toBe(false);
    expect(HabitCadenceSchema.safeParse(every(61)).success).toBe(false);
    expect(HabitCadenceSchema.safeParse(every(60)).success).toBe(true);
    expect(HabitSchema.safeParse({ ...habit, title: "  " }).success).toBe(false);
  });

  it("trims a keyword and turns an empty one into null", () => {
    expect(HabitSchema.parse({ ...habit, keyword: "  gym " }).keyword).toBe("gym");
    expect(HabitSchema.parse({ ...habit, keyword: "   " }).keyword).toBeNull();
  });
});
