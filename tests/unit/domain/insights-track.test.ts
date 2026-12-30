import { describe, expect, it } from "vitest";
import { addDays } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import {
  historyWeeks,
  normalizeTitle,
  trackSuggestion,
  type Span,
} from "@/modules/insights/domain";
import type { Instant, LifeAreaId, LocalDate } from "@/modules/shared/domain";

const AREA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const weeks = historyWeeks("2026-12-10" as LocalDate, "monday");
const full = weeks.slice(0, -1); // 8 full weeks, oldest first
const spanIn = (weekIdx: number, title = "Practice", n = 0): Span => {
  const date = addDays(weeks[weekIdx]!.start, 1);
  return {
    key: `${weekIdx}-${n}-${title}`,
    title,
    lifeAreaId: AREA,
    alsoLifeAreaIds: [],
    busy: true,
    kind: "event",
    start: `${date}T10:00:00.000Z` as Instant,
    end: `${date}T11:00:00.000Z` as Instant,
    date,
  };
};
const habit = (keyword: string | null): Habit => ({
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as Habit["id"],
  lifeAreaId: AREA,
  title: "H" as Habit["title"],
  cadence: { kind: "per_week", times: 1 },
  counting: "events",
  keyword,
  active: true,
  createdAt: "2026-01-01T00:00:00.000Z" as Instant,
});
const run = (spans: Span[], habits: Habit[] = [], hidden = new Set<string>()) =>
  trackSuggestion({ areaId: AREA, spans, weeks, habits, hidden });
const inWeeks = (idx: number[], title = "Practice") => idx.map((i) => spanIn(i, title));

describe("normalizeTitle", () => {
  it("lowercases, strips punctuation, collapses spaces", () => {
    expect(normalizeTitle("  Practice!  ")).toBe("practice");
    expect(normalizeTitle("Band   practice, ok")).toBe("band practice ok");
  });
});

describe("trackSuggestion", () => {
  it("counts a span through its also-area", () => {
    const spans = inWeeks([2, 3, 4, 5, 6]).map((s) => ({
      ...s,
      lifeAreaId: null,
      alsoLifeAreaIds: [AREA],
    }));
    expect(run(spans)?.weeks).toBe(5);
  });
  it("suggests a title seen in 5 of the last 6 full weeks", () => {
    expect(run(inWeeks([2, 3, 4, 5, 6]))).toEqual({
      key: `track:${AREA}:practice`,
      title: "Practice",
      weeks: 5,
      perWeek: 1,
    });
  });
  it("ignores the current week and weeks before the last 6", () => {
    expect(run(inWeeks([0, 1, 2, 3, 8]))).toBeNull();
  });
  it("null with 3 of 6 weeks", () => {
    expect(run(inWeeks([2, 4, 6]))).toBeNull();
  });
  it("covered by a habit keyword", () => {
    expect(run(inWeeks([2, 3, 4, 5, 6]), [habit("practice")])).toBeNull();
    expect(run(inWeeks([2, 3, 4, 5, 6]), [{ ...habit("practice"), active: false }])).not.toBeNull();
  });
  it("hidden key", () => {
    expect(run(inWeeks([2, 3, 4, 5, 6]), [], new Set([`track:${AREA}:practice`]))).toBeNull();
  });
  it("groups 'practice!' with 'Practice' and picks the most common spelling; median per week", () => {
    const spans = [
      ...[2, 3, 4, 5].flatMap((i) => [spanIn(i, "Practice", 0), spanIn(i, "Practice", 1)]),
      spanIn(6, "practice!"),
    ];
    expect(run(spans)).toMatchObject({ title: "Practice", weeks: 5, perWeek: 2 });
  });
  it("skips a title too long to save (over 200 characters)", () => {
    expect(run(inWeeks([2, 3, 4, 5, 6], "x".repeat(201)))).toBeNull();
    expect(run(inWeeks([2, 3, 4, 5, 6], "x".repeat(200)))).toMatchObject({ weeks: 5 });
  });
  it("full is 8 weeks", () => expect(full).toHaveLength(8));
});
