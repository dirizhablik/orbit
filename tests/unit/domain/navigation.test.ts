import { describe, expect, it } from "vitest";
import {
  addDays,
  monthGridRange,
  parseDayParam,
  parseMonthParam,
  parseWeekParam,
  weekStartOf,
} from "@/modules/events/domain";
import { syncWindowNotes } from "@/modules/integrations/domain";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";

const date = (value: string) => LocalDateSchema.parse(value);
const today = date("2026-12-07"); // a Monday

describe("parseDayParam", () => {
  it("accepts 2026-12-09; returns today for nonsense, 2026-02-30 and undefined", () => {
    expect(parseDayParam("2026-12-09", today)).toBe("2026-12-09");
    expect(parseDayParam("nonsense", today)).toBe(today);
    expect(parseDayParam("2026-02-30", today)).toBe(today);
    expect(parseDayParam(undefined, today)).toBe(today);
  });
});

describe("weeks", () => {
  it("weekStartOf a Wednesday is the Monday or the Sunday before", () => {
    expect(weekStartOf(date("2026-12-09"), "monday")).toBe("2026-12-07");
    expect(weekStartOf(date("2026-12-09"), "sunday")).toBe("2026-12-06");
    expect(weekStartOf(date("2026-12-06"), "sunday")).toBe("2026-12-06");
  });

  it("parseWeekParam snaps a Wednesday to Monday (monday weeks) and to Sunday (sunday weeks)", () => {
    expect(parseWeekParam("2026-12-09", today, "monday")).toBe("2026-12-07");
    expect(parseWeekParam("2026-12-09", today, "sunday")).toBe("2026-12-06");
    expect(parseWeekParam(undefined, today, "sunday")).toBe("2026-12-06");
    expect(parseWeekParam("2026-13-01", today, "monday")).toBe("2026-12-07");
  });
});

describe("months", () => {
  it("parseMonthParam rejects 2026-13 and 12-2026", () => {
    expect(parseMonthParam("2027-02", today)).toBe("2027-02-01");
    expect(parseMonthParam("2026-13", today)).toBe("2026-12-01");
    expect(parseMonthParam("12-2026", today)).toBe("2026-12-01");
    expect(parseMonthParam(undefined, today)).toBe("2026-12-01");
  });

  it("monthGridRange for Feb 2027 starting Monday covers whole weeks", () => {
    // Feb 1 2027 is a Monday and Feb 28 a Sunday: exactly four weeks.
    expect(monthGridRange(date("2027-02-01"), "monday")).toEqual({
      from: "2027-02-01",
      to: "2027-03-01",
    });
    // Dec 2026 starts on a Tuesday and ends on a Thursday.
    expect(monthGridRange(date("2026-12-01"), "monday")).toEqual({
      from: "2026-11-30",
      to: "2027-01-04",
    });
  });

  it("addDays crosses the year end", () => {
    expect(addDays(date("2026-12-30"), 3)).toBe("2027-01-02");
    expect(addDays(date("2027-01-02"), -3)).toBe("2026-12-30");
  });
});

describe("years outside 1900–2199", () => {
  it("fall back to today, this week or this month instead of throwing later", () => {
    expect(parseDayParam("9999-12-31", today)).toBe(today);
    expect(parseDayParam("0000-01-03", today)).toBe(today);
    expect(parseWeekParam("9999-12-31", today, "monday")).toBe("2026-12-07");
    expect(parseMonthParam("9999-12", today)).toBe("2026-12-01");
  });
});

describe("syncWindowNotes", () => {
  const ny = zone("America/New_York");
  const now = instant("2026-12-07T17:00:00Z");

  it("is empty inside the window", () => {
    expect(syncWindowNotes({ from: date("2026-12-07"), to: date("2026-12-14") }, now, ny)).toEqual({
      before: null,
      after: null,
    });
  });

  it('gives "after" 182 days ahead', () => {
    // 182 days after Dec 7 2026 is Jun 7 2027.
    expect(syncWindowNotes({ from: date("2027-06-07"), to: date("2027-06-14") }, now, ny)).toEqual({
      before: null,
      after: "2027-06-07",
    });
  });

  it('gives "before" 56 days back', () => {
    // 56 days before Dec 7 2026 is Oct 12 2026.
    expect(syncWindowNotes({ from: date("2026-10-05"), to: date("2026-10-12") }, now, ny)).toEqual({
      before: "2026-10-12",
      after: null,
    });
  });
});
