import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE, RoutineSchema, bedMinute } from "@/modules/basics/domain";

describe("routine", () => {
  it("round-trips the defaults", () => {
    expect(RoutineSchema.parse(DEFAULT_ROUTINE)).toEqual(DEFAULT_ROUTINE);
  });

  it("refuses a minute off the 15-minute step", () => {
    expect(RoutineSchema.safeParse({ ...DEFAULT_ROUTINE, up: 481 }).success).toBe(false);
    expect(
      RoutineSchema.safeParse({
        ...DEFAULT_ROUTINE,
        meals: { ...DEFAULT_ROUTINE.meals, lunch: 755 },
      }).success,
    ).toBe(false);
  });

  it("refuses unknown keys and out-of-range minutes", () => {
    expect(RoutineSchema.safeParse({ ...DEFAULT_ROUTINE, extra: 1 }).success).toBe(false);
    expect(RoutineSchema.safeParse({ ...DEFAULT_ROUTINE, bed: 1455 }).success).toBe(false);
    expect(RoutineSchema.safeParse({ ...DEFAULT_ROUTINE, up: 1440 }).success).toBe(false);
  });

  it("counts a bed time after midnight as the next day's minutes", () => {
    expect(bedMinute({ ...DEFAULT_ROUTINE, bed: 30 })).toBe(1470);
    expect(bedMinute({ ...DEFAULT_ROUTINE, bed: 1380 })).toBe(1380);
    expect(bedMinute(DEFAULT_ROUTINE)).toBe(1440);
  });
});
