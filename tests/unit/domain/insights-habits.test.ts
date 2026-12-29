import { describe, expect, it } from "vitest";
import { addDays } from "@/modules/events/domain";
import type { Habit, HabitCheckoff } from "@/modules/habits/domain";
import {
  habitMatches,
  habitOccurrences,
  habitSlipping,
  habitSquares,
  habitStreak,
  historyWeeks,
  typicalMinutes,
  type Span,
} from "@/modules/insights/domain";
import type { HabitId, Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const UTC = "UTC" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const AREA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const HID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as HabitId;
const d = (s: string) => s as LocalDate;

const habit = (over: Partial<Habit> = {}): Habit => ({
  id: HID,
  lifeAreaId: AREA,
  title: "Gym" as Habit["title"],
  cadence: { kind: "per_week", times: 3 },
  counting: "events",
  keyword: null,
  active: true,
  createdAt: "2026-01-01T00:00:00.000Z" as Instant,
  ...over,
});
const span = (key: string, date: string, title = "Gym", minutes = 60, area = AREA): Span => ({
  key,
  title,
  lifeAreaId: area,
  alsoLifeAreaIds: [],
  busy: true,
  kind: "event",
  start: `${date}T10:00:00.000Z` as Instant,
  end: new Date(Date.parse(`${date}T10:00:00.000Z`) + minutes * 60_000).toISOString() as Instant,
  date: d(date),
});
const check = (date: string): HabitCheckoff => ({ habitId: HID, date: d(date) });

describe("habitMatches", () => {
  it("needs the same area and the keyword, case-insensitively", () => {
    const run = habit({ keyword: "run" });
    expect(habitMatches(run, span("a", "2026-12-07", "Morning Run"))).toBe(true);
    expect(habitMatches(run, span("b", "2026-12-07", "Gym"))).toBe(false);
    expect(habitMatches(run, span("c", "2026-12-07", "Run", 60, OTHER))).toBe(false);
  });
  it("matches through the also-area", () => {
    const s = { ...span("a", "2026-12-07", "Run", 60, OTHER), alsoLifeAreaIds: [AREA] };
    expect(habitMatches(habit({ keyword: "run" }), s)).toBe(true);
  });
  it("never matches a check-off habit", () => {
    expect(habitMatches(habit({ counting: "checkoff" }), span("a", "2026-12-07"))).toBe(false);
  });
});

describe("habitOccurrences", () => {
  it("per_week counts each event", () => {
    const spans = [span("a", "2026-12-07"), span("b", "2026-12-07"), span("c", "2026-12-09")];
    expect(habitOccurrences(habit(), spans, [])).toEqual([
      "2026-12-07",
      "2026-12-07",
      "2026-12-09",
    ]);
  });
  it("every_days counts a day once", () => {
    const h = habit({ cadence: { kind: "every_days", days: 2 } });
    expect(habitOccurrences(h, [span("a", "2026-12-07"), span("b", "2026-12-07")], [])).toEqual([
      "2026-12-07",
    ]);
  });
  it("both: an event and a check-off on one day count once", () => {
    const h = habit({ counting: "both" });
    expect(
      habitOccurrences(h, [span("a", "2026-12-07")], [check("2026-12-07"), check("2026-12-08")]),
    ).toEqual(["2026-12-07", "2026-12-08"]);
  });
  it("check-off habits ignore events; event habits ignore check-offs", () => {
    expect(
      habitOccurrences(
        habit({ counting: "checkoff" }),
        [span("a", "2026-12-07")],
        [check("2026-12-08")],
      ),
    ).toEqual(["2026-12-08"]);
    expect(habitOccurrences(habit(), [], [check("2026-12-08")])).toEqual([]);
  });
  it("a span split across midnight counts once, on its start day", () => {
    const pieces = [span("a", "2026-12-08"), span("a", "2026-12-07")];
    expect(habitOccurrences(habit(), pieces, [])).toEqual(["2026-12-07"]);
  });
});

describe("squares and streak", () => {
  const today = d("2026-12-10"); // Thursday
  const weeks = historyWeeks(today, "monday");
  const full = (w: { start: LocalDate }) => [0, 1, 2].map((i) => addDays(w.start, i));

  it("fills a week once its target is met", () => {
    const occ = habitOccurrences(
      habit(),
      [span("a", "2026-12-07"), span("b", "2026-12-07"), span("c", "2026-12-09")],
      [],
    );
    const squares = habitSquares(habit(), occ, weeks);
    expect(squares).toHaveLength(9);
    expect(squares[8]).toBe(true);
    expect(squares[7]).toBe(false);
  });
  it("the current week is null until met", () => {
    expect(habitSquares(habit(), [], weeks)[8]).toBeNull();
  });
  it("streak: 0 when the last full week missed, 8 when all filled, 9 with the current week", () => {
    expect(habitStreak([true, true, true, true, true, true, true, false, null])).toBe(0);
    const eight = weeks.slice(0, 8).flatMap(full);
    const sq8 = habitSquares(habit(), eight, weeks);
    expect(habitStreak(sq8)).toBe(8);
    expect(habitStreak([...sq8.slice(0, 8), true])).toBe(9);
  });
});

describe("habitSlipping", () => {
  const today = d("2026-12-10");
  const start = d("2026-10-08");
  it("slips past ceil(2 x gap) days", () => {
    expect(habitSlipping(habit(), [d("2026-12-01")], [], today, start, UTC)).toEqual({
      days: 9,
      never: false,
    });
    expect(habitSlipping(habit(), [d("2026-12-06")], [], today, start, UTC)).toBeNull();
  });
  it("a matching event in the next 7 days means not slipping", () => {
    expect(
      habitSlipping(habit(), [d("2026-12-01")], [span("n", "2026-12-11")], today, start, UTC),
    ).toBeNull();
  });
  it("never happened: measured from the later of window start and creation", () => {
    const young = habit({ createdAt: "2026-12-07T08:00:00.000Z" as Instant });
    expect(habitSlipping(young, [], [], today, start, UTC)).toBeNull();
    const old = habit({ createdAt: "2026-11-10T08:00:00.000Z" as Instant });
    expect(habitSlipping(old, [], [], today, start, UTC)).toEqual({ days: 30, never: true });
  });
});

describe("habitSlipping zone", () => {
  it("reads createdAt as a date in the profile zone", () => {
    // 2026-12-07T20:00Z is Dec 8 in Tokyo, Dec 7 in UTC
    const h = habit({ createdAt: "2026-12-07T20:00:00.000Z" as Instant });
    const today = d("2026-12-13");
    expect(habitSlipping(h, [], [], today, d("2026-10-08"), TOKYO)).toBeNull(); // 5 days, threshold 5
    expect(habitSlipping(h, [], [], today, d("2026-10-08"), UTC)).toEqual({
      days: 6,
      never: true,
    });
  });
});

describe("typicalMinutes", () => {
  it("is the median rounded to 15", () => {
    const spans = [
      span("a", "2026-12-01", "Gym", 50),
      span("b", "2026-12-02", "Gym", 70),
      span("c", "2026-12-03", "Gym", 95),
    ];
    expect(typicalMinutes(habit(), spans)).toBe(75);
  });
  it("is 60 with no matches", () => {
    expect(typicalMinutes(habit(), [])).toBe(60);
  });
});
