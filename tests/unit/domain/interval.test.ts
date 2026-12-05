import { describe, expect, it } from "vitest";
import { findOverlappingPairs, overlapMinutes, rangesOverlap } from "@/modules/shared/domain";
import { instant } from "../fixtures";

const range = (start: string, end: string) => ({
  start: instant(`2026-01-05T${start}:00Z`),
  end: instant(`2026-01-05T${end}:00Z`),
});

describe("rangesOverlap", () => {
  it("detects partial and full containment", () => {
    expect(rangesOverlap(range("09:00", "10:00"), range("09:30", "10:30"))).toBe(true);
    expect(rangesOverlap(range("09:00", "12:00"), range("10:00", "11:00"))).toBe(true);
  });

  it("does not treat back-to-back ranges as overlapping (half-open)", () => {
    expect(rangesOverlap(range("09:00", "10:00"), range("10:00", "11:00"))).toBe(false);
    expect(overlapMinutes(range("09:00", "10:00"), range("10:00", "11:00"))).toBe(0);
  });

  it("measures overlap in minutes", () => {
    expect(overlapMinutes(range("09:00", "10:00"), range("09:45", "11:00"))).toBe(15);
  });
});

describe("findOverlappingPairs", () => {
  it("returns every overlapping pair by original index", () => {
    const ranges = [
      range("13:00", "14:00"),
      range("09:00", "11:00"),
      range("10:00", "10:30"),
      range("10:15", "13:30"),
      range("15:00", "16:00"),
    ];
    expect(findOverlappingPairs(ranges)).toEqual([
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
  });

  it("handles empty input and identical ranges", () => {
    expect(findOverlappingPairs([])).toEqual([]);
    expect(findOverlappingPairs([range("09:00", "10:00"), range("09:00", "10:00")])).toEqual([
      [0, 1],
    ]);
  });
});
