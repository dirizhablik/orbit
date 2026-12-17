import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTINE,
  RoutineSchema,
  bedMinute,
  heavyAfterMinute,
  planBasics,
  slotEndMinute,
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

  it("ends the slot finder's day at 22:00, the heavy-work cutoff, or wind-down, whichever is first", () => {
    const r = (over: Partial<typeof DEFAULT_ROUTINE>) => ({ ...DEFAULT_ROUTINE, ...over });
    expect(slotEndMinute(DEFAULT_ROUTINE)).toBe(1320);
    expect(slotEndMinute(r({ heavyAfter: 60, bed: 120 }))).toBe(1320); // 1am: 22:00 still caps
    expect(slotEndMinute(r({ heavyAfter: 1200 }))).toBe(1200);
    expect(slotEndMinute(r({ bed: 1260 }))).toBe(1200); // bed 21:00: nothing after 20:00
    expect(slotEndMinute(r({ bed: 0 }))).toBe(1320); // midnight
    expect(slotEndMinute(r({ bed: 720 }))).toBe(660); // noon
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
