import { describe, expect, it } from "vitest";
import {
  formatRule,
  parseDateList,
  parseRule,
  wallTimeToInstant,
  type EventTiming,
  type RepeatRule,
} from "@/modules/events/domain";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";

const ny = zone("America/New_York");
const never = { kind: "never" } as const;

// 2026-12-08 is a Tuesday.
const timedStart: EventTiming = {
  kind: "timed",
  start: instant("2026-12-08T14:00:00Z"),
  end: instant("2026-12-08T15:00:00Z"),
  timeZone: ny,
};
const allDayStart: EventTiming = {
  kind: "all_day",
  startDate: LocalDateSchema.parse("2026-12-08"),
  endDate: LocalDateSchema.parse("2026-12-09"),
};

describe("parseRule", () => {
  it("reads weekly days", () => {
    expect(parseRule("RRULE:FREQ=WEEKLY;BYDAY=MO,WE", timedStart)).toEqual({
      freq: "weekly",
      interval: 1,
      days: ["MO", "WE"],
      end: never,
    });
  });

  it("defaults weekly days to the start's weekday", () => {
    expect(parseRule("RRULE:FREQ=WEEKLY", timedStart)).toMatchObject({ days: ["TU"] });
    expect(parseRule("RRULE:FREQ=WEEKLY", allDayStart)).toMatchObject({ days: ["TU"] });
  });

  it("uses the start's local weekday, not the UTC one", () => {
    const lateEvening: EventTiming = {
      ...timedStart,
      start: instant("2026-12-09T02:00:00Z"), // Tuesday 21:00 in New York
      end: instant("2026-12-09T03:00:00Z"),
    };
    expect(parseRule("RRULE:FREQ=WEEKLY", lateEvening)).toMatchObject({ days: ["TU"] });
  });

  it("reads monthly nth weekday", () => {
    expect(parseRule("RRULE:FREQ=MONTHLY;BYDAY=-1FR", timedStart)).toMatchObject({
      freq: "monthly",
      on: { kind: "weekday", nth: -1, day: "FR" },
    });
    expect(parseRule("RRULE:FREQ=MONTHLY;BYDAY=2TU", timedStart)).toMatchObject({
      on: { kind: "weekday", nth: 2, day: "TU" },
    });
    expect(parseRule("RRULE:FREQ=MONTHLY", timedStart)).toMatchObject({ on: { kind: "day" } });
  });

  it("reads a single BYMONTHDAY equal to the start's day as monthly on the day", () => {
    expect(parseRule("RRULE:FREQ=MONTHLY;BYMONTHDAY=8", timedStart)).toMatchObject({
      freq: "monthly",
      on: { kind: "day" },
    });
    expect(parseRule("RRULE:FREQ=MONTHLY;BYMONTHDAY=8", allDayStart)).toMatchObject({
      on: { kind: "day" },
    });
  });

  it("reads interval and count", () => {
    expect(parseRule("RRULE:FREQ=DAILY;INTERVAL=2;COUNT=10", timedStart)).toEqual({
      freq: "daily",
      interval: 2,
      end: { kind: "count", count: 10 },
    });
  });

  it("reads UNTIL as an instant for timed series", () => {
    expect(parseRule("RRULE:FREQ=DAILY;UNTIL=20261231T045959Z", timedStart)).toMatchObject({
      end: { kind: "until", until: "2026-12-31T04:59:59Z" },
    });
  });

  it("turns a date UNTIL on a timed series into the end of that local day", () => {
    expect(parseRule("RRULE:FREQ=DAILY;UNTIL=20261231", timedStart)).toMatchObject({
      end: { kind: "until", until: "2027-01-01T04:59:59Z" },
    });
    // Summer time: 23:59:59 EDT is 03:59:59Z the next day.
    expect(parseRule("RRULE:FREQ=DAILY;UNTIL=20260701", timedStart)).toMatchObject({
      end: { kind: "until", until: "2026-07-02T03:59:59Z" },
    });
  });

  it("keeps a date UNTIL as a date for all-day series", () => {
    expect(parseRule("RRULE:FREQ=DAILY;UNTIL=20261231", allDayStart)).toMatchObject({
      end: { kind: "until", until: "2026-12-31" },
    });
  });

  it("accepts and ignores WKST", () => {
    expect(parseRule("RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=MO", timedStart)).toMatchObject({
      days: ["MO"],
    });
  });

  it.each([
    "RRULE:FREQ=HOURLY",
    "RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1",
    "RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15",
    "RRULE:FREQ=MONTHLY;BYMONTHDAY=15",
    "RRULE:FREQ=WEEKLY;BYMONTHDAY=8",
    "RRULE:FREQ=MONTHLY;BYMONTHDAY=8;BYDAY=TU",
    "RRULE:FREQ=MONTHLY;BYDAY=1MO,3MO",
    "RRULE:FREQ=MONTHLY;BYDAY=5TU",
    "RRULE:FREQ=MONTHLY;BYDAY=MO,TU",
    "RRULE:FREQ=DAILY;COUNT=3;UNTIL=20261231",
    "RRULE:FREQ=DAILY;INTERVAL=0",
    "RRULE:FREQ=DAILY;COUNT=0",
    "RRULE:FREQ=DAILY;BYDAY=MO",
    "RRULE:FREQ=WEEKLY;BYDAY=2MO",
    "RRULE:FREQ=WEEKLY;BYDAY=XX",
    "RRULE:FREQ=DAILY;UNTIL=nonsense",
    "EXDATE:20261215T141500Z",
    "garbage",
    "",
  ])("rejects %j as unsupported", (line) => {
    expect(parseRule(line, timedStart)).toBe("unsupported");
  });
});

describe("formatRule", () => {
  const rules: RepeatRule[] = [
    { freq: "weekly", interval: 1, days: ["MO", "WE"], end: never },
    { freq: "weekly", interval: 2, days: ["TU"], end: { kind: "count", count: 5 } },
    { freq: "daily", interval: 1, end: never },
    { freq: "daily", interval: 3, end: { kind: "until", until: instant("2026-12-31T04:59:59Z") } },
    { freq: "monthly", interval: 1, on: { kind: "day" }, end: never },
    {
      freq: "monthly",
      interval: 1,
      on: { kind: "weekday", nth: -1, day: "FR" },
      end: { kind: "count", count: 4 },
    },
    { freq: "yearly", interval: 1, end: never },
  ];

  it("writes the RRULE line", () => {
    expect(formatRule(rules[0]!)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,WE");
    expect(formatRule(rules[1]!)).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;COUNT=5");
    expect(formatRule(rules[3]!)).toBe("RRULE:FREQ=DAILY;INTERVAL=3;UNTIL=20261231T045959Z");
    expect(formatRule(rules[5]!)).toBe("RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=4");
  });

  it.each(rules.map((rule) => [formatRule(rule), rule] as const))(
    "round-trips %s",
    (line, rule) => {
      expect(parseRule(line, timedStart)).toEqual(rule);
    },
  );

  it("round-trips a date UNTIL on an all-day series", () => {
    const rule: RepeatRule = {
      freq: "daily",
      interval: 1,
      end: { kind: "until", until: LocalDateSchema.parse("2026-12-31") },
    };
    expect(formatRule(rule)).toBe("RRULE:FREQ=DAILY;UNTIL=20261231");
    expect(parseRule(formatRule(rule), allDayStart)).toEqual(rule);
  });
});

describe("wallTimeToInstant", () => {
  const at = (date: string, minutes: number) =>
    wallTimeToInstant(LocalDateSchema.parse(date), minutes, ny);

  it("converts an ordinary wall time", () => {
    expect(at("2026-12-15", 9 * 60 + 15)).toBe("2026-12-15T14:15:00Z");
  });

  it("moves a spring-forward gap time forward by the gap", () => {
    expect(at("2027-03-14", 2 * 60 + 30)).toBe("2027-03-14T07:30:00Z"); // 3:30 EDT
  });

  it("uses the first of two fall-back times", () => {
    expect(at("2026-11-01", 60 + 30)).toBe("2026-11-01T05:30:00Z"); // EDT
  });
});

describe("parseDateList", () => {
  it("reads TZID wall times", () => {
    expect(
      parseDateList("EXDATE;TZID=America/New_York:20261215T091500,20261222T091500", ny),
    ).toEqual(["2026-12-15T14:15:00Z", "2026-12-22T14:15:00Z"]);
  });

  it("reads date values", () => {
    expect(parseDateList("EXDATE;VALUE=DATE:20261225", ny)).toEqual(["2026-12-25"]);
  });

  it("reads UTC instants", () => {
    expect(parseDateList("EXDATE:20261215T141500Z", ny)).toEqual(["2026-12-15T14:15:00Z"]);
  });

  it("reads RDATE and falls back to the series zone for floating times", () => {
    expect(parseDateList("RDATE:20261215T091500", ny)).toEqual(["2026-12-15T14:15:00Z"]);
  });

  it("keeps the same wall time across DST", () => {
    expect(parseDateList("EXDATE;TZID=America/New_York:20260307T093000", ny)).toEqual([
      "2026-03-07T14:30:00Z", // EST
    ]);
    expect(parseDateList("EXDATE;TZID=America/New_York:20260309T093000", ny)).toEqual([
      "2026-03-09T13:30:00Z", // EDT
    ]);
  });

  it("moves an EXDATE in the spring-forward gap to 3:30", () => {
    expect(parseDateList("EXDATE;TZID=America/New_York:20270314T023000", ny)).toEqual([
      "2027-03-14T07:30:00Z",
    ]);
  });

  it.each([
    "EXDATE:",
    "EXDATE:nonsense",
    "EXDATE;TZID=Not/AZone:20261215T091500",
    "EXDATE;VALUE=DATE:20261301",
    "RRULE:FREQ=DAILY",
    "",
  ])("returns null for malformed %j", (line) => {
    expect(parseDateList(line, ny)).toBeNull();
  });
});
