process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { describe, expect, it } from "vitest";
import {
  addDays,
  wallTimeToInstant,
  type CalendarDay,
  type CalendarItem,
} from "@/modules/events/domain";
import {
  bucketMinutes,
  bucketOfInstant,
  historyWeeks,
  hoursText,
  minutesByArea,
  spansOf,
  weeklyMinutes,
  weeklyMinutesSoFar,
} from "@/modules/insights/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;

function ev(
  key: string,
  start: string,
  end: string,
  area: LifeAreaId | null = A,
  also: LifeAreaId | null = null,
): CalendarItem {
  return {
    key,
    kind: "event",
    title: key,
    timing: { kind: "timed", start: at(start), end: at(end) },
    lifeAreaId: area,
    alsoLifeAreaIds: (also ? [also] : []) as readonly LifeAreaId[],
    busy: true,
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

describe("two-area events", () => {
  const spans = (items: CalendarItem[]) => spansOf([day("2026-12-08", ...items)], NY);
  const hour = ["2026-12-08T15:00:00.000Z", "2026-12-08T16:00:00.000Z"] as const;
  const r = range("2026-12-08", "2026-12-09");
  it("counts fully under each area, or half under each", () => {
    const s = spans([ev("a", ...hour, A, B)]);
    const full = minutesByArea(s, r, FAR);
    const half = minutesByArea(s, r, FAR, "half");
    expect([full.get(A), full.get(B)]).toEqual([60, 60]);
    expect([half.get(A), half.get(B)]).toEqual([30, 30]);
  });
  it("leaves a one-area span unchanged under both", () => {
    const s = spans([ev("a", ...hour)]);
    expect(minutesByArea(s, r, FAR, "half").get(A)).toBe(60);
    expect(minutesByArea(s, r, FAR).get(A)).toBe(60);
  });
  it("merges overlaps per area; the heavier share wins where they overlap", () => {
    const s = spans([
      ev("a", ...hour, A, B),
      ev("b", "2026-12-08T15:30:00.000Z", "2026-12-08T16:30:00.000Z", A),
    ]);
    expect(minutesByArea(s, r, FAR).get(A)).toBe(90);
    const half = minutesByArea(s, r, FAR, "half");
    // A: 15:00-15:30 half (15) + 15:30-16:30 full (60)
    expect([half.get(A), half.get(B)]).toEqual([75, 30]);
  });
  it("keeps the week's total at real time in half share", () => {
    const weeks = [{ start: d("2026-12-07"), end: d("2026-12-14") }];
    const [w] = weeklyMinutes(spans([ev("a", ...hour, A, B)]), weeks, FAR, "half");
    expect([...w!.values()].reduce((a, b) => a + b, 0)).toBe(60);
  });
  it("splits time-of-day buckets by share", () => {
    const row = bucketMinutes(spans([ev("a", ...hour, A, B)]), NY, "half");
    expect([row.get(A)!.morning, row.get(B)!.morning]).toEqual([30, 30]);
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
  // Clocks fall back at 02:00 EDT on 2026-11-01 (06:00Z); that day is 25 hours long.
  const dates = Array.from({ length: 7 }, (_, i) => addDays(d("2026-10-26"), i));
  const daily = dates.map((date) => {
    // 01:30-02:30 wall time, EDT (UTC-4) before Nov 1, EST (UTC-5) from Nov 1 02:00 local on
    const [y, m, dd] = date.split("-").map(Number);
    const base = Date.UTC(y!, m! - 1, dd!, 1, 30);
    const offset = date <= "2026-11-01" ? 4 : 5;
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

describe("DST boundaries in New York", () => {
  it("splits 23:00 Oct 31 to 01:00 Nov 1 into 60 minutes per day", () => {
    const item = ev("x", "2026-11-01T03:00:00.000Z", "2026-11-01T05:00:00.000Z");
    const spans = spansOf([day("2026-10-31", item), day("2026-11-01", item)], NY);
    const one = (date: string, next: string) => minutesByArea(spans, range(date, next), FAR).get(A);
    expect([one("2026-10-31", "2026-11-01"), one("2026-11-01", "2026-11-02")]).toEqual([60, 60]);
  });
  it("counts 00:00-05:00 on the 25-hour day as 360 night minutes", () => {
    const item = ev("x", "2026-11-01T04:00:00.000Z", "2026-11-01T10:00:00.000Z");
    expect(bucketMinutes(spansOf([day("2026-11-01", item)], NY), NY).get(A)!.night).toBe(360);
  });
  it("counts 01:00-04:00 on the spring-forward day as 120 minutes", () => {
    const item = ev("x", "2026-03-08T06:00:00.000Z", "2026-03-08T08:00:00.000Z");
    const spans = spansOf([day("2026-03-08", item)], NY);
    expect(minutesByArea(spans, range("2026-03-08", "2026-03-09"), FAR).get(A)).toBe(120);
  });
  it("splits 04:30-05:30 on the spring-forward day into 30 night and 30 morning", () => {
    const item = ev("x", "2026-03-08T08:30:00.000Z", "2026-03-08T09:30:00.000Z");
    const m = bucketMinutes(spansOf([day("2026-03-08", item)], NY), NY).get(A)!;
    expect([m.night, m.morning]).toEqual([30, 30]);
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
    expect(bucketOfInstant(at("2026-11-01T09:00:00.000Z"), NY)).toBe("night"); // 04:00 EST
  });
});

describe("hoursText", () => {
  it.each([
    [0, "0h"],
    [45, "45m"],
    [59.4, "59m"],
    [59.6, "1h"],
    [60, "1h"],
    [150, "2.5h"],
    [1620, "27h"],
  ])("%s -> %s", (m, text) => expect(hoursText(m)).toBe(text));
});

describe("weeklyMinutesSoFar", () => {
  // One hour at 09:00 and one at 15:00 local every day of every week.
  const run = (zone: TimeZoneId, firstMonday: string, nowIso: string, n = 2) => {
    const weeks = Array.from({ length: n }, (_, i) => {
      const start = addDays(d(firstMonday), i * 7);
      return { start, end: addDays(start, 7) };
    });
    const days = weeks.flatMap((w) =>
      Array.from({ length: 7 }, (_, k) => {
        const date = addDays(w.start, k);
        const iso = (h: number) => wallTimeToInstant(date, h * 60, zone);
        return day(date, ev(`a${date}`, iso(9), iso(10)), ev(`b${date}`, iso(15), iso(16)));
      }),
    );
    return weeklyMinutesSoFar(spansOf(days, zone), weeks, at(nowIso), zone, "full").map(
      (m) => m.get(A) ?? 0,
    );
  };
  it("caps the earlier week at the same weekday and wall time (zone differs from server)", () => {
    // Wed 12:00 New York = 17:00Z: Mon and Tue both hours plus Wed 09:00 = 3 hours.
    expect(run(NY, "2026-12-07", "2026-12-09T17:00:00.000Z", 1)).toEqual([300]);
    expect(run(NY, "2026-11-30", "2026-12-09T17:00:00.000Z")).toEqual([300, 300]);
  });
  it("keeps the wall time across fall-back (Nov 1)", () => {
    // Prior week Oct 26-Nov 1 holds the 25-hour day; now is Wed Nov 11 12:00 EST = 17:00Z.
    expect(run(NY, "2026-11-02", "2026-11-11T17:00:00.000Z")[0]).toBe(300);
    expect(run(NY, "2026-10-26", "2026-11-04T17:00:00.000Z")).toEqual([300, 300]);
  });
  it("keeps the wall time across spring-forward (Mar 8)", () => {
    // Wed Mar 11 12:00 EDT = 16:00Z; the earlier week holds Sunday Mar 8.
    expect(run(NY, "2026-03-02", "2026-03-11T16:00:00.000Z")).toEqual([300, 300]);
  });
  it("works across month end and year end", () => {
    expect(run(NY, "2026-12-28", "2027-01-06T17:00:00.000Z")).toEqual([300, 300]);
  });

  describe("on a transition Sunday (k = 6)", () => {
    // One all-day event on the transition Sunday of the earlier week; minutes counted = real time up to the cap.
    const onSunday = (sunday: string, monday: string, nowIso: string) => {
      const weeks = [0, 7].map((n) => ({
        start: addDays(d(monday), n),
        end: addDays(d(monday), n + 7),
      }));
      const wholeDay = ev(
        "all",
        wallTimeToInstant(d(sunday), 0, NY),
        wallTimeToInstant(addDays(d(sunday), 1), 0, NY),
      );
      const spans = spansOf([day(sunday, wholeDay)], NY);
      return weeklyMinutesSoFar(spans, weeks, at(nowIso), NY)[0]!.get(A) ?? 0;
    };
    it("fall-back: noon is 13 real hours after midnight, not 12", () => {
      expect(onSunday("2026-11-01", "2026-10-26", "2026-11-08T17:00:00.000Z")).toBe(780);
    });
    it("spring-forward: noon is 11 real hours after midnight, not 12", () => {
      expect(onSunday("2026-03-08", "2026-03-02", "2026-03-15T16:00:00.000Z")).toBe(660);
    });
    it("spring-forward: a cap at 03:00 is 2 real hours after midnight (naive arithmetic gives 180)", () => {
      // now = Sun Mar 15 03:00 EDT; Mar 8 03:00 EDT is the first instant after the gap.
      expect(onSunday("2026-03-08", "2026-03-02", "2026-03-15T07:00:00.000Z")).toBe(120);
    });
    it("fall-back: a cap at 02:30 is 3.5 real hours after midnight (naive arithmetic gives 150)", () => {
      // now = Sun Nov 8 02:30 EST; Nov 1 02:30 EST comes after the repeated hour.
      expect(onSunday("2026-11-01", "2026-10-26", "2026-11-08T07:30:00.000Z")).toBe(210);
    });
  });
});
