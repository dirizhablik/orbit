import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTINE,
  RoutineSchema,
  bedMinute,
  heavyAfterMinute,
  mealWindow,
  offRanges,
  planBasics,
} from "@/modules/basics/domain";
import { wallTimeToInstant } from "@/modules/events/domain";
import { TimeZoneIdSchema, type LocalDate } from "@/modules/shared/domain";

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

  it("reads bed 0 as midnight (1440) and bed 720 as noon (720)", () => {
    expect(bedMinute({ ...DEFAULT_ROUTINE, bed: 0 })).toBe(1440);
    expect(bedMinute({ ...DEFAULT_ROUTINE, bed: 720 })).toBe(720);
  });

  it("counts a heavy-work cutoff after midnight as the next day's minutes", () => {
    expect(heavyAfterMinute({ ...DEFAULT_ROUTINE, heavyAfter: 60 })).toBe(1500);
    expect(heavyAfterMinute({ ...DEFAULT_ROUTINE, heavyAfter: 0 })).toBe(1440);
    expect(heavyAfterMinute({ ...DEFAULT_ROUTINE, heavyAfter: 1260 })).toBe(1260);
    expect(heavyAfterMinute({ ...DEFAULT_ROUTINE, heavyAfter: 720 })).toBe(720);
  });

  it("puts off hours from the heavy-work cutoff (or wind-down) to the usual wake", () => {
    const r = (over: Partial<typeof DEFAULT_ROUTINE>) => ({ ...DEFAULT_ROUTINE, ...over });
    expect(offRanges(DEFAULT_ROUTINE)).toEqual([
      [0, 480],
      [1320, 1440],
    ]);
    // Bed 01:00, heavy work until 23:00, up 09:00.
    expect(offRanges(r({ bed: 60, heavyAfter: 1380, up: 540 }))).toEqual([
      [0, 540],
      [1380, 1440],
    ]);
    // Night shift: up 15:00, bed 07:00, heavy work until 05:00.
    expect(offRanges(r({ up: 900, bed: 420, heavyAfter: 300 }))).toEqual([[300, 900]]);
    // Bed 21:00: wind-down from 20:00 comes before the 22:00 cutoff.
    expect(offRanges(r({ bed: 1260 }))).toEqual([
      [0, 480],
      [1200, 1440],
    ]);
    // Bed at noon: wind-down from 11:00.
    expect(offRanges(r({ bed: 720 }))).toEqual([
      [0, 480],
      [660, 1440],
    ]);
  });

  it("measures the awake day from wake when the cutoff and bed sit on opposite sides of noon", () => {
    const r = (over: Partial<typeof DEFAULT_ROUTINE>) => ({ ...DEFAULT_ROUTINE, ...over });
    // Afternoon sleeper: up 21:00, heavy work until 11:00, bed 13:00. Off 11:00 to 21:00.
    expect(offRanges(r({ up: 1260, heavyAfter: 660, bed: 780 }))).toEqual([[660, 1260]]);
    // Early riser: up 04:00, heavy work until 11:00, bed 20:00. Off 11:00 to 04:00.
    expect(offRanges(r({ up: 240, heavyAfter: 660, bed: 1200 }))).toEqual([
      [0, 240],
      [660, 1440],
    ]);
  });

  it("a cutoff at the wake time is no cutoff, not a day with no awake hours", () => {
    const r = (over: Partial<typeof DEFAULT_ROUTINE>) => ({ ...DEFAULT_ROUTINE, ...over });
    // Up 08:00, heavy work until 08:00, bed 00:00: only the 23:00 wind-down ends the day.
    expect(offRanges(r({ heavyAfter: 480 }))).toEqual([
      [0, 480],
      [1380, 1440],
    ]);
    // Bed 09:00, an hour after an 08:00 wake: the 22:00 cutoff ends the day.
    expect(offRanges(r({ bed: 540 }))).toEqual([
      [0, 480],
      [1320, 1440],
    ]);
  });

  it("winds down the hour before bed at bed 0 (midnight) and bed 720 (noon)", () => {
    const zone = TimeZoneIdSchema.parse("America/New_York");
    const date = "2026-03-02" as LocalDate;
    const wind = (bed: number) =>
      planBasics({
        date,
        zone,
        items: [],
        routine: { ...DEFAULT_ROUTINE, bed },
        places: [],
        walks: [],
        overrides: [],
        nearby: [],
        sleepOverrides: [],
        now: wallTimeToInstant(date, 0, zone),
      }).find((b) => b.kind === "wind");
    expect(wind(0)).toMatchObject({
      start: wallTimeToInstant(date, 1380, zone),
      end: wallTimeToInstant("2026-03-03" as LocalDate, 0, zone),
    });
    expect(wind(720)).toMatchObject({
      start: wallTimeToInstant(date, 660, zone),
      end: wallTimeToInstant(date, 720, zone),
    });
  });
});

describe("mealWindow", () => {
  it("is 90 minutes before to 150 after the meal", () => {
    expect(mealWindow(DEFAULT_ROUTINE, "lunch")).toEqual({ from: 660, to: 900 });
  });

  it("starts no earlier than waking", () => {
    const r = { ...DEFAULT_ROUTINE, up: 330, meals: { ...DEFAULT_ROUTINE.meals, breakfast: 360 } };
    expect(mealWindow(r, "breakfast")).toEqual({ from: 330, to: 510 });
  });

  it("never reaches into wind-down", () => {
    const r = { ...DEFAULT_ROUTINE, bed: 1380, meals: { ...DEFAULT_ROUTINE.meals, dinner: 1260 } };
    expect(mealWindow(r, "dinner")).toEqual({ from: 1170, to: 1320 });
  });

  it("is unclipped for a meal outside the usual awake span", () => {
    const r = { ...DEFAULT_ROUTINE, meals: { ...DEFAULT_ROUTINE.meals, dinner: 120 } };
    expect(mealWindow(r, "dinner")).toEqual({ from: 30, to: 270 });
  });
});
