import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE, suggestRoutine, type BasicOverride } from "@/modules/basics/domain";
import { addDays } from "@/modules/events/domain";
import { LocalDateSchema, type LocalDate } from "@/modules/shared/domain";

const today = LocalDateSchema.parse("2026-12-10");
const day = (back: number): LocalDate => addDays(today, -back);
const move = (back: number, minute: number): BasicOverride => ({
  date: day(back),
  meal: "lunch",
  skipped: false,
  movedMinute: minute,
});
const skip = (back: number): BasicOverride => ({
  date: day(back),
  meal: "lunch",
  skipped: true,
  movedMinute: null,
});
const run = (overrides: BasicOverride[], hidden: string[] = []) =>
  suggestRoutine({ routine: DEFAULT_ROUTINE, overrides, hidden: new Set(hidden), today });
const at = (h: number, m: number) => h * 60 + m;

describe("suggestRoutine", () => {
  it("suggests lunch 13:30 when 4 of 6 lunches moved to 13:20-13:40", () => {
    const out = run([
      move(1, at(13, 20)),
      move(2, at(13, 30)),
      move(3, at(13, 30)),
      move(4, at(13, 40)),
    ]);
    expect(out).toEqual([{ id: "routine:lunch:810", meal: "lunch", minute: 810 }]);
  });
  it("needs 4 moves", () => {
    expect(run([move(1, 810), move(2, 810), move(3, 810)])).toEqual([]);
  });
  it("needs the moves within 30 minutes of each other", () => {
    expect(run([move(1, 780), move(2, 810), move(3, 825), move(4, 825)])).toEqual([]);
  });
  it("needs the mean 30 minutes from the usual", () => {
    expect(run([move(1, 765), move(2, 765), move(3, 765), move(4, 765)])).toEqual([]);
  });
  it("skips don't count as days: the scan reaches back past them", () => {
    const moves = [move(1, 810), move(2, 810), move(3, 810), move(7, 810)];
    expect(run([...moves, skip(4), skip(5), skip(6)])).toHaveLength(1);
  });
  it("skips on days 1-3 leave too few moves", () => {
    expect(run([skip(1), skip(2), skip(3), move(4, 810), move(5, 810), move(6, 810)])).toEqual([]);
  });
  it("a spread of exactly 30 counts; a shift of exactly 30 counts", () => {
    expect(run([move(1, 795), move(2, 795), move(3, 825), move(4, 825)])).toHaveLength(1);
    expect(run([move(1, 780), move(2, 780), move(3, 780), move(4, 780)])).toHaveLength(1);
    expect(run([move(1, 765), move(2, 765), move(3, 765), move(4, 765)])).toEqual([]);
  });
  it("leaves out today", () => {
    const today4 = [{ ...move(1, 810), date: today }, move(1, 810), move(2, 810), move(3, 810)];
    expect(run(today4)).toEqual([]);
  });
  it("stays quiet for a hidden id; a later shift is a new id", () => {
    const at1330 = [move(1, 810), move(2, 810), move(3, 810), move(4, 810)];
    expect(run(at1330, ["routine:lunch:810"])).toEqual([]);
    const at1415 = [move(1, 855), move(2, 855), move(3, 855), move(4, 855)];
    expect(run(at1415, ["routine:lunch:810"])).toEqual([
      { id: "routine:lunch:855", meal: "lunch", minute: 855 },
    ]);
  });
  it("a dismissed 13:30 stays quiet at 13:45 and returns at 14:00", () => {
    const at = (m: number) => [move(1, m), move(2, m), move(3, m), move(4, m)];
    expect(run(at(825), ["routine:lunch:810"])).toEqual([]);
    expect(run(at(840), ["routine:lunch:810"])).toHaveLength(1);
    expect(run(at(825), ["routine:dinner:810"])).toHaveLength(1);
  });

  it("suggests a 10:45 breakfast for someone whose breakfast is 09:30", () => {
    const routine = {
      ...DEFAULT_ROUTINE,
      meals: { ...DEFAULT_ROUTINE.meals, breakfast: at(9, 30) },
    };
    const overrides = [1, 2, 3, 4].map((back): BasicOverride => ({
      date: day(back),
      meal: "breakfast",
      skipped: false,
      movedMinute: at(10, 45),
    }));
    const out = suggestRoutine({ routine, overrides, hidden: new Set(), today });
    expect(out).toEqual([{ id: "routine:breakfast:645", meal: "breakfast", minute: 645 }]);
  });
});
