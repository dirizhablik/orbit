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
  it("ignores skipped days and reaches back for another day", () => {
    const moves = [move(2, 810), move(3, 810), move(4, 810), move(5, 810)];
    expect(run([skip(1), ...moves])).toHaveLength(1);
    // without the skip the same 4 moves are still 4 of the last 6
    expect(run(moves)).toHaveLength(1);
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
});
