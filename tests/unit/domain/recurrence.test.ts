import { describe, expect, it } from "vitest";
import {
  countBefore,
  describeRule,
  firstRuleDate,
  formatRule,
  occurrences,
  parseDateList,
  parseRule,
  RepeatRuleSchema,
  startOnRule,
  wallTimeToInstant,
  type EventTiming,
  type RepeatRule,
  type Weekday,
} from "@/modules/events/domain";
import { LocalDateSchema, type InstantRange } from "@/modules/shared/domain";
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
      weekStart: "MO",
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

  it("reads WKST on weekly rules", () => {
    expect(parseRule("RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=MO", timedStart)).toMatchObject({
      days: ["MO"],
      weekStart: "SU",
    });
    expect(parseRule("RRULE:FREQ=WEEKLY;WKST=XX", timedStart)).toBe("unsupported");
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
    { freq: "weekly", interval: 1, days: ["MO", "WE"], weekStart: "MO", end: never },
    { freq: "weekly", interval: 1, days: ["SU", "MO"], weekStart: "SU", end: never },
    {
      freq: "weekly",
      interval: 2,
      days: ["TU"],
      weekStart: "MO",
      end: { kind: "count", count: 5 },
    },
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
    expect(formatRule(rules[2]!)).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;COUNT=5");
    expect(formatRule(rules[1]!)).toBe("RRULE:FREQ=WEEKLY;BYDAY=SU,MO;WKST=SU");
    expect(formatRule(rules[4]!)).toBe("RRULE:FREQ=DAILY;INTERVAL=3;UNTIL=20261231T045959Z");
    expect(formatRule(rules[6]!)).toBe("RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=4");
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

describe("parseRule limits", () => {
  it("dedupes a repeated BYDAY", () => {
    expect(parseRule("RRULE:FREQ=WEEKLY;BYDAY=MO,MO", timedStart)).toMatchObject({ days: ["MO"] });
  });

  it("bounds INTERVAL to 1-999 and COUNT to 1-5000", () => {
    expect(parseRule("RRULE:FREQ=DAILY;INTERVAL=999", timedStart)).toMatchObject({ interval: 999 });
    expect(parseRule("RRULE:FREQ=DAILY;INTERVAL=1000", timedStart)).toBe("unsupported");
    expect(parseRule("RRULE:FREQ=DAILY;COUNT=5000", timedStart)).toMatchObject({
      end: { kind: "count", count: 5000 },
    });
    expect(parseRule("RRULE:FREQ=DAILY;COUNT=5001", timedStart)).toBe("unsupported");
  });

  it("applies the same bounds in RepeatRuleSchema", () => {
    expect(RepeatRuleSchema.safeParse({ freq: "daily", interval: 1000, end: never }).success).toBe(
      false,
    );
    expect(
      RepeatRuleSchema.safeParse({
        freq: "daily",
        interval: 1,
        end: { kind: "count", count: 5001 },
      }).success,
    ).toBe(false);
  });
});

describe("occurrences", () => {
  const range = (start: string, end: string): InstantRange => ({
    start: instant(start),
    end: instant(end),
  });
  const timed = (start: string, end: string, timeZone = ny): EventTiming => ({
    kind: "timed",
    start: instant(start),
    end: instant(end),
    timeZone,
  });
  const allDay = (startDate: string, endDate: string): EventTiming => ({
    kind: "all_day",
    startDate: LocalDateSchema.parse(startDate),
    endDate: LocalDateSchema.parse(endDate),
  });
  const rule = (line: string, timing: EventTiming): RepeatRule => {
    const parsed = parseRule(line, timing);
    if (parsed === "unsupported") throw new Error(`unsupported ${line}`);
    return parsed;
  };
  const starts = (timing: EventTiming, line: string, r: InstantRange, viewer = ny) =>
    occurrences({ timing, rule: rule(line, timing) }, r, viewer).map((o) => o.originalStart);

  it("expands weekly MO,WE with the series' duration", () => {
    const timing = timed("2026-11-02T14:00:00Z", "2026-11-02T15:15:00Z");
    const result = occurrences(
      { timing, rule: rule("RRULE:FREQ=WEEKLY;BYDAY=MO,WE", timing) },
      range("2026-11-02T00:00:00Z", "2026-11-16T00:00:00Z"),
      ny,
    );
    expect(result.map((o) => o.originalStart)).toEqual([
      "2026-11-02T14:00:00Z",
      "2026-11-04T14:00:00Z",
      "2026-11-09T14:00:00Z",
      "2026-11-11T14:00:00Z",
    ]);
    expect(result[1]!.timing).toEqual(timed("2026-11-04T14:00:00Z", "2026-11-04T15:15:00Z"));
  });

  it("keeps 9:00 local across spring-forward", () => {
    const timing = timed("2027-03-07T14:00:00Z", "2027-03-07T15:00:00Z");
    expect(
      starts(timing, "RRULE:FREQ=WEEKLY", range("2027-03-07T00:00:00Z", "2027-03-23T00:00:00Z")),
    ).toEqual(["2027-03-07T14:00:00Z", "2027-03-14T13:00:00Z", "2027-03-21T13:00:00Z"]);
  });

  it("moves a 2:30 occurrence in the spring-forward gap to 3:30", () => {
    const timing = timed("2027-03-13T07:30:00Z", "2027-03-13T08:30:00Z");
    expect(
      starts(timing, "RRULE:FREQ=DAILY", range("2027-03-13T00:00:00Z", "2027-03-16T00:00:00Z")),
    ).toEqual(["2027-03-13T07:30:00Z", "2027-03-14T07:30:00Z", "2027-03-15T06:30:00Z"]);
  });

  it("uses the first 1:30 on fall-back", () => {
    const timing = timed("2026-10-31T05:30:00Z", "2026-10-31T06:00:00Z");
    expect(
      starts(timing, "RRULE:FREQ=DAILY", range("2026-10-31T00:00:00Z", "2026-11-03T00:00:00Z")),
    ).toEqual(["2026-10-31T05:30:00Z", "2026-11-01T05:30:00Z", "2026-11-02T06:30:00Z"]);
  });

  it("expands in the series' zone when the viewer is elsewhere", () => {
    const timing = timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z");
    // A Chicago day: 2026-12-15 00:00-24:00 CST.
    expect(
      starts(
        timing,
        "RRULE:FREQ=WEEKLY",
        range("2026-12-15T06:00:00Z", "2026-12-16T06:00:00Z"),
        zone("America/Chicago"),
      ),
    ).toEqual(["2026-12-15T14:00:00Z"]);
  });

  it("skips months without a 31st", () => {
    const timing = timed("2027-01-31T14:00:00Z", "2027-01-31T15:00:00Z");
    const months = starts(
      timing,
      "RRULE:FREQ=MONTHLY",
      range("2027-01-01T00:00:00Z", "2028-01-01T00:00:00Z"),
    ).map((s) => s.slice(5, 7));
    expect(months).toEqual(["01", "03", "05", "07", "08", "10", "12"]);
  });

  it("expands the last Friday and the second Tuesday", () => {
    const wide = range("2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    expect(
      starts(allDay("2026-12-25", "2026-12-26"), "RRULE:FREQ=MONTHLY;BYDAY=-1FR", wide),
    ).toEqual(["2026-12-25", "2027-01-29", "2027-02-26"]);
    expect(
      starts(allDay("2026-12-08", "2026-12-09"), "RRULE:FREQ=MONTHLY;BYDAY=2TU", wide),
    ).toEqual(["2026-12-08", "2027-01-12", "2027-02-09"]);
  });

  it("repeats Feb 29 only in leap years", () => {
    expect(
      starts(
        allDay("2028-02-29", "2028-03-01"),
        "RRULE:FREQ=YEARLY",
        range("2028-01-01T00:00:00Z", "2033-01-01T00:00:00Z"),
      ),
    ).toEqual(["2028-02-29", "2032-02-29"]);
  });

  it("counts COUNT over generated occurrences, whatever the range", () => {
    const timing = allDay("2026-12-08", "2026-12-09");
    const line = "RRULE:FREQ=DAILY;COUNT=3";
    expect(starts(timing, line, range("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z"))).toEqual([
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
    expect(starts(timing, line, range("2026-12-10T05:00:00Z", "2027-01-01T00:00:00Z"))).toEqual([
      "2026-12-10",
    ]);
    expect(starts(timing, line, range("2026-12-11T05:00:00Z", "2027-01-01T00:00:00Z"))).toEqual([]);
  });

  it("includes an occurrence starting exactly at UNTIL", () => {
    const timing = timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z");
    expect(
      starts(
        timing,
        "RRULE:FREQ=DAILY;UNTIL=20261210T140000Z",
        range("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z"),
      ),
    ).toEqual(["2026-12-08T14:00:00Z", "2026-12-09T14:00:00Z", "2026-12-10T14:00:00Z"]);
  });

  it("steps INTERVAL=2 across a month end and the year end", () => {
    const wide = range("2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    expect(
      starts(allDay("2026-12-30", "2026-12-31"), "RRULE:FREQ=DAILY;INTERVAL=2", wide).slice(0, 3),
    ).toEqual(["2026-12-30", "2027-01-01", "2027-01-03"]);
    expect(
      starts(allDay("2027-01-30", "2027-01-31"), "RRULE:FREQ=DAILY;INTERVAL=2", wide).slice(0, 3),
    ).toEqual(["2027-01-30", "2027-02-01", "2027-02-03"]);
  });

  it("keeps an all-day series' span", () => {
    const timing = allDay("2026-12-08", "2026-12-10");
    const result = occurrences(
      { timing, rule: rule("RRULE:FREQ=WEEKLY", timing) },
      range("2026-12-08T00:00:00Z", "2026-12-23T00:00:00Z"),
      ny,
    );
    expect(result.map((o) => o.timing)).toEqual([
      allDay("2026-12-08", "2026-12-10"),
      allDay("2026-12-15", "2026-12-17"),
      allDay("2026-12-22", "2026-12-24"),
    ]);
  });

  it("includes an occurrence that started before the range but ends inside it", () => {
    const timing = timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z");
    expect(
      starts(timing, "RRULE:FREQ=DAILY", range("2026-12-09T14:30:00Z", "2026-12-09T16:00:00Z")),
    ).toEqual(["2026-12-09T14:00:00Z"]);
    expect(
      starts(timing, "RRULE:FREQ=DAILY", range("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z")),
    ).toEqual([]);
  });

  it("honors WKST=SU with INTERVAL=2", () => {
    const timing = allDay("2026-11-01", "2026-11-02"); // a Sunday
    const wide = range("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z");
    expect(
      starts(timing, "RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=SU,MO", wide).slice(0, 4),
    ).toEqual(["2026-11-01", "2026-11-02", "2026-11-15", "2026-11-16"]);
    expect(starts(timing, "RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=SU,MO", wide).slice(0, 4)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-08",
      "2026-11-09",
    ]);
  });

  it("always counts the start as the first occurrence", () => {
    const wide = range("2026-11-01T00:00:00Z", "2027-03-01T00:00:00Z");
    // Tuesday start, BYDAY=MO,WE.
    expect(
      starts(allDay("2026-11-03", "2026-11-04"), "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=2", wide),
    ).toEqual(["2026-11-03", "2026-11-04"]);
    // 2026-11-03 is the first Tuesday, not the second; the start still comes first.
    expect(
      starts(allDay("2026-11-03", "2026-11-04"), "RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=2", wide),
    ).toEqual(["2026-11-03", "2026-11-10"]);
  });

  it("a rule ending before its start still shows its start", () => {
    const wide = range("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z");
    // Wednesday 02:00 in London; the rule ends at the end of Tuesday there.
    const london = zone("Europe/London");
    expect(
      starts(
        timed("2026-11-04T02:00:00Z", "2026-11-04T03:00:00Z", london),
        "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261103T235959Z",
        wide,
      ),
    ).toEqual(["2026-11-04T02:00:00Z"]);
    expect(
      starts(
        allDay("2026-11-04", "2026-11-05"),
        "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261103",
        wide,
      ),
    ).toEqual(["2026-11-04"]);
  });

  it("keeps the stored start and its seconds", () => {
    const wide = range("2026-12-01T00:00:00Z", "2026-12-04T00:00:00Z");
    expect(
      starts(timed("2026-12-01T14:00:30Z", "2026-12-01T15:00:30Z"), "RRULE:FREQ=DAILY", wide),
    ).toEqual(["2026-12-01T14:00:30Z", "2026-12-02T14:00:30Z", "2026-12-03T14:00:30Z"]);
    // Stored at the second 1:30 on fall-back; later days use the usual wall time.
    expect(
      starts(
        timed("2026-11-01T06:30:00Z", "2026-11-01T07:00:00Z"),
        "RRULE:FREQ=DAILY",
        range("2026-11-01T00:00:00Z", "2026-11-04T00:00:00Z"),
      ),
    ).toEqual(["2026-11-01T06:30:00Z", "2026-11-02T06:30:00Z", "2026-11-03T06:30:00Z"]);
  });

  it("answers quickly for a daily series started 20 years before the range", () => {
    const timing = timed("2006-12-08T14:00:00Z", "2006-12-08T15:00:00Z");
    const t0 = performance.now();
    const result = starts(
      timing,
      "RRULE:FREQ=DAILY",
      range("2026-12-07T00:00:00Z", "2026-12-10T00:00:00Z"),
    );
    expect(result).toEqual([
      "2026-12-07T14:00:00Z",
      "2026-12-08T14:00:00Z",
      "2026-12-09T14:00:00Z",
    ]);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe("describeRule", () => {
  // timedStart is Tuesday 2026-12-08 09:00 in New York.
  const d = (rule: RepeatRule, start: EventTiming = timedStart) => describeRule(rule, start, ny);
  const weekly = (
    days: ("MO" | "TU" | "WE" | "FR")[],
    interval = 1,
    end: RepeatRule["end"] = never,
  ): RepeatRule => ({
    freq: "weekly",
    interval,
    days,
    weekStart: "MO",
    end,
  });
  it.each([
    [{ freq: "daily", interval: 1, end: never }, "Daily"],
    [{ freq: "daily", interval: 2, end: never }, "Every 2 days"],
    [weekly(["MO"]), "Weekly on Monday"],
    [weekly(["MO", "WE"]), "Weekly on Monday and Wednesday"],
    [weekly(["MO", "WE", "FR"]), "Weekly on Monday, Wednesday and Friday"],
    [weekly(["TU"], 2), "Every 2 weeks on Tuesday"],
    [{ freq: "monthly", interval: 1, on: { kind: "day" }, end: never }, "Monthly on day 8"],
    [
      { freq: "monthly", interval: 1, on: { kind: "weekday", nth: 2, day: "TU" }, end: never },
      "Monthly on the second Tuesday",
    ],
    [
      { freq: "monthly", interval: 1, on: { kind: "weekday", nth: -1, day: "FR" }, end: never },
      "Monthly on the last Friday",
    ],
    [{ freq: "monthly", interval: 3, on: { kind: "day" }, end: never }, "Every 3 months on day 8"],
    [{ freq: "yearly", interval: 1, end: never }, "Yearly on December 8"],
    [weekly(["MO"], 1, { kind: "count", count: 10 }), "Weekly on Monday, 10 times"],
    [weekly(["MO"], 1, { kind: "count", count: 1 }), "Weekly on Monday, once"],
    [
      {
        freq: "daily",
        interval: 1,
        end: { kind: "until", until: instant("2027-01-01T04:00:00Z") },
      },
      "Daily, until Dec 31, 2026",
    ],
  ] as [RepeatRule, string][])("%j", (rule, text) => {
    expect(d(rule)).toBe(text);
  });
  it("uses the start's date in the zone, and for all-day the start date", () => {
    // 2026-03-04T03:00Z is still Mar 3 in New York.
    const late: EventTiming = {
      ...timedStart,
      start: instant("2026-03-04T03:00:00Z"),
      end: instant("2026-03-04T04:00:00Z"),
    } as EventTiming;
    expect(d({ freq: "yearly", interval: 1, end: never }, late)).toBe("Yearly on March 3");
    expect(
      d(
        {
          freq: "yearly",
          interval: 2,
          end: { kind: "until", until: LocalDateSchema.parse("2030-01-05") },
        },
        allDayStart,
      ),
    ).toBe("Every 2 years on December 8, until Jan 5, 2030");
  });
});

const d = (date: string) => LocalDateSchema.parse(date);

describe("firstRuleDate", () => {
  const weekly = (days: Weekday[]): Extract<RepeatRule, { freq: "weekly" }> => ({
    freq: "weekly",
    interval: 1,
    days,
    weekStart: "MO",
    end: never,
  });
  it("skips a start the rule doesn't produce", () => {
    // Tuesday 2026-12-08; the rule became Wednesdays.
    expect(firstRuleDate(weekly(["WE"]), d("2026-12-08"), d("2026-12-08"))).toBe("2026-12-09");
  });
  it("keeps a start the rule produces", () => {
    expect(firstRuleDate(weekly(["TU"]), d("2026-12-08"), d("2026-12-08"))).toBe("2026-12-08");
  });
  it("keeps the phase of an every-2-weeks rule", () => {
    const rule = { ...weekly(["TU"]), interval: 2 };
    expect(firstRuleDate(rule, d("2026-12-08"), d("2026-12-09"))).toBe("2026-12-22");
  });
  it("monthly on the 31st skips months without one", () => {
    const rule: RepeatRule = { freq: "monthly", interval: 1, on: { kind: "day" }, end: never };
    expect(firstRuleDate(rule, d("2026-01-31"), d("2026-02-01"))).toBe("2026-03-31");
  });
});

describe("startOnRule", () => {
  const weekly = (days: Weekday[]): RepeatRule => ({
    freq: "weekly",
    interval: 1,
    days,
    weekStart: "MO",
    end: never,
  });
  const timedNY = (start: string, end: string): EventTiming => ({
    kind: "timed",
    start: instant(start),
    end: instant(end),
    timeZone: ny,
  });
  it("moves a start the rule skips to the rule's first date, keeping the wall time and length", () => {
    // Tue 2026-12-08 10-11am New York, made to repeat on Mondays and Wednesdays.
    const tuesday = timedNY("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z");
    expect(startOnRule(tuesday, weekly(["MO", "WE"]))).toEqual(
      timedNY("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"),
    );
  });
  it("returns a start the rule produces unchanged", () => {
    const tuesday = timedNY("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z");
    expect(startOnRule(tuesday, weekly(["TU"]))).toEqual(tuesday);
  });
  it("moves an all-day start, keeping its days", () => {
    expect(startOnRule(allDayStart, weekly(["FR"]))).toEqual({
      kind: "all_day",
      startDate: d("2026-12-11"),
      endDate: d("2026-12-12"),
    });
  });
  it("keeps 9am across spring-forward", () => {
    // Fri 2027-03-12 9am EST; Mon 2027-03-15 is EDT (UTC-4).
    const friday = timedNY("2027-03-12T14:00:00Z", "2027-03-12T15:00:00Z");
    expect(startOnRule(friday, weekly(["MO"]))).toEqual(
      timedNY("2027-03-15T13:00:00Z", "2027-03-15T14:00:00Z"),
    );
  });
});

describe("countBefore", () => {
  const dailyCount = (count: number): RepeatRule => ({
    freq: "daily",
    interval: 1,
    end: { kind: "count", count },
  });
  // Takes UTC instants; 14:00Z is 09:00 in New York in December.
  const timedNY = (start: string, end: string): EventTiming => ({
    kind: "timed",
    start: instant(`${start}:00Z`),
    end: instant(`${end}:00Z`),
    timeZone: ny,
  });
  it("counts the start and generated dates before the cut", () => {
    const series = {
      timing: timedNY("2026-12-07T14:00", "2026-12-07T15:00"),
      rule: dailyCount(10),
    };
    expect(countBefore(series, d("2026-12-10"))).toBe(3); // Dec 7, 8, 9
  });
  it("never counts past the rule's COUNT", () => {
    const series = {
      timing: timedNY("2026-12-07T14:00", "2026-12-07T15:00"),
      rule: dailyCount(2),
    };
    expect(countBefore(series, d("2026-12-20"))).toBe(2);
  });
});
