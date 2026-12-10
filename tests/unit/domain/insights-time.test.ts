process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { describe, expect, it } from "vitest";
import { addDays, type CalendarDay, type CalendarItem } from "@/modules/events/domain";
import {
  bucketMinutes,
  bucketOfInstant,
  historyWeeks,
  hoursText,
  minutesByArea,
  spansOf,
  weeklyMinutes,
} from "@/modules/insights/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;

function ev(key: string, start: string, end: string, area: LifeAreaId | null = A): CalendarItem {
  return {
    key,
    kind: "event",
    title: key,
    timing: { kind: "timed", start: at(start), end: at(end) },
    lifeAreaId: area,
  } as CalendarItem;
}
function day(date: string, ...timed: CalendarItem[]): CalendarDay {
  return { date: d(date), allDay: [], timed, due: [] };
}
const FAR = at("2030-01-01T00:00:00.000Z");
const range = (from: string, to: string) => ({ from: d(from), to: d(to) });

describe("historyWeeks", () => {
  it("is 9 weeks, oldest first, the last being this week", () => {
    const weeks = historyWeeks(d("2026-12-10"), "monday");
    expect(weeks).toHaveLength(9);
    expect(weeks[0]).toEqual({ start: "2026-10-12", end: "2026-10-19" });
    expect(weeks[8]).toEqual({ start: "2026-12-07", end: "2026-12-14" });
  });
  it("starts on Sunday when asked", () => {
    expect(historyWeeks(d("2026-12-10"), "sunday")[8]!.start).toBe("2026-12-06");
  });
});

describe("minutesByArea", () => {
  const spans = (items: CalendarItem[]) => spansOf([day("2026-12-08", ...items)], NY);
  it("merges overlapping events in one area", () => {
    const s = spans([
      ev("a", "2026-12-08T15:00:00.000Z", "2026-12-08T17:00:00.000Z"),
      ev("b", "2026-12-08T16:00:00.000Z", "2026-12-08T18:00:00.000Z"),
    ]);
    expect(minutesByArea(s, range("2026-12-08", "2026-12-09"), FAR).get(A)).toBe(180);
  });
  it("counts overlaps in two areas for each", () => {
    const s = spans([
      ev("a", "2026-12-08T15:00:00.000Z", "2026-12-08T17:00:00.000Z", A),
      ev("b", "2026-12-08T16:00:00.000Z", "2026-12-08T18:00:00.000Z", B),
    ]);
    const m = minutesByArea(s, range("2026-12-08", "2026-12-09"), FAR);
    expect([m.get(A), m.get(B)]).toEqual([120, 120]);
  });
  it("ignores all-day and due items", () => {
    const due = { ...ev("x", "2026-12-08T15:00:00.000Z", "2026-12-08T16:00:00.000Z"), kind: "due" };
    const allDay = {
      ...ev("y", "2026-12-08T15:00:00.000Z", "2026-12-08T16:00:00.000Z"),
      timing: { kind: "all_day", startDate: d("2026-12-08"), endDate: d("2026-12-09") },
    } as CalendarItem;
    expect(spans([due as CalendarItem, allDay])).toEqual([]);
  });
  it("counts only up to until", () => {
    const s = spans([ev("a", "2026-12-08T15:00:00.000Z", "2026-12-08T17:00:00.000Z")]);
    const m = minutesByArea(s, range("2026-12-08", "2026-12-09"), at("2026-12-08T15:30:00.000Z"));
    expect(m.get(A)).toBe(30);
  });
});

describe("weeks and midnight", () => {
  it("gives a Sunday 23:00 to Monday 01:00 event an hour in each week", () => {
    // New York is UTC-5 in December: 23:00 Sun = 04:00Z Mon
    const item = ev("late", "2026-12-07T04:00:00.000Z", "2026-12-07T06:00:00.000Z");
    const days = [day("2026-12-06", item), day("2026-12-07", item)];
    const weeks = [
      { start: d("2026-11-30"), end: d("2026-12-07") },
      { start: d("2026-12-07"), end: d("2026-12-14") },
    ];
    const result = weeklyMinutes(spansOf(days, NY), weeks, FAR);
    expect(result.map((m) => m.get(A))).toEqual([60, 60]);
  });
  it("counts the current week only up to now", () => {
    const s = spansOf(
      [day("2026-12-08", ev("a", "2026-12-08T15:00:00.000Z", "2026-12-08T17:00:00.000Z"))],
      NY,
    );
    const weeks = [{ start: d("2026-12-07"), end: d("2026-12-14") }];
    expect(weeklyMinutes(s, weeks, at("2026-12-08T16:00:00.000Z"))[0]!.get(A)).toBe(60);
  });
});

describe("DST fall-back week in New York (machine in Tokyo)", () => {
  // 01:30-02:30 local is the repeated hour on 2026-11-01: 05:30Z-07:30Z is 120 real minutes
  const dates = Array.from({ length: 7 }, (_, i) => addDays(d("2026-10-26"), i));
  const daily = dates.map((date) => {
    // 01:30-02:30 wall time, EDT (UTC-4) before Nov 1, EST (UTC-5) from Nov 1 02:00 local on
    const [y, m, dd] = date.split("-").map(Number);
    const base = Date.UTC(y!, m! - 1, dd!, 1, 30);
    const offset = date < "2026-11-01" ? 4 : date === "2026-11-01" ? 4 : 5;
    const start = base + offset * 3_600_000;
    return day(
      date,
      ev(`e-${date}`, new Date(start).toISOString(), new Date(start + 3_600_000).toISOString()),
    );
  });
  it("counts 60 minutes every day and none twice", () => {
    const spans = spansOf(daily, NY);
    for (const date of dates) {
      expect(minutesByArea(spans, range(date, addDays(date, 1)), FAR).get(A)).toBe(60);
    }
  });
  it("buckets by New York wall time", () => {
    const m = bucketMinutes(spansOf(daily, NY), NY).get(A)!;
    expect(m.night).toBe(420);
    expect(m.morning).toBe(0);
  });
});

describe("buckets", () => {
  it("splits 16:00-18:00 into afternoon and evening", () => {
    const s = spansOf(
      [day("2026-12-08", ev("a", "2026-12-08T21:00:00.000Z", "2026-12-08T23:00:00.000Z"))],
      NY,
    );
    expect(bucketMinutes(s, NY).get(A)).toEqual({
      morning: 0,
      afternoon: 60,
      evening: 60,
      night: 0,
    });
  });
  it("counts 23:00-01:00 as night", () => {
    const item = ev("a", "2026-12-09T04:00:00.000Z", "2026-12-09T06:00:00.000Z");
    const s = spansOf([day("2026-12-08", item), day("2026-12-09", item)], NY);
    expect(bucketMinutes(s, NY).get(A)!.night).toBe(120);
  });
  it("names the bucket of an instant in the zone", () => {
    expect(bucketOfInstant(at("2026-12-08T14:00:00.000Z"), NY)).toBe("morning"); // 09:00
    expect(bucketOfInstant(at("2026-12-08T10:00:00.000Z"), NY)).toBe("morning"); // 05:00
  });
});

describe("hoursText", () => {
  it.each([
    [0, "0h"],
    [45, "45m"],
    [60, "1h"],
    [150, "2.5h"],
    [1620, "27h"],
  ])("%s -> %s", (m, text) => expect(hoursText(m)).toBe(text));
});
