import { describe, expect, it } from "vitest";
import { dropText, firstOverlap } from "@/components/calendar/drag-copy";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const at = (hhmm: string) => `2026-12-08T${hhmm}:00-05:00` as Instant;
const timed = (start: string, end: string) => ({
  kind: "timed" as const,
  start: new Date(at(start)).toISOString() as Instant,
  end: new Date(at(end)).toISOString() as Instant,
});
const item = (key: string, over: Partial<CalendarItem> = {}): CalendarItem => ({
  key,
  kind: "event",
  title: key,
  timing: timed("09:00", "10:00"),
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: null,
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaId: null,
  areaGuess: null,
  overdue: false,
  task: null,
  ...over,
});

const A = item("A", { timing: timed("09:00", "10:00") });
const B = item("B", { timing: timed("09:30", "11:00"), busy: false });
const C = item("C", { timing: timed("10:00", "11:00") });
const D = item("D", {
  timing: {
    kind: "all_day",
    startDate: "2026-12-08" as LocalDate,
    endDate: "2026-12-09" as LocalDate,
  },
});
const E = item("E", {
  kind: "due",
  timing: { kind: "due", at: null, date: "2026-12-08" as LocalDate },
});
const day: CalendarDay = {
  date: "2026-12-08" as LocalDate,
  allDay: [D],
  timed: [A, B, C],
  due: [E],
};

describe("firstOverlap", () => {
  it("finds the first busy timed event, half-open, skipping itself", () => {
    expect(firstOverlap("X", timed("09:45", "10:15"), [day])).toBe(A);
    expect(firstOverlap("X", timed("10:00", "10:30"), [day])).toBe(C);
    expect(firstOverlap("A", timed("09:00", "09:30"), [day])).toBeNull();
    expect(firstOverlap("X", timed("12:00", "13:00"), [day])).toBeNull();
  });

  it("finds one on the next day when the timing crosses midnight", () => {
    const early = item("F", {
      timing: {
        kind: "timed",
        start: "2026-12-09T05:30:00Z" as Instant, // 00:30 Wednesday in New York
        end: "2026-12-09T06:30:00Z" as Instant,
      },
    });
    const wednesday: CalendarDay = { ...day, date: "2026-12-09" as LocalDate, timed: [early] };
    const lateTuesday = timed("23:00", "23:59");
    lateTuesday.end = "2026-12-09T06:00:00Z" as Instant; // 23:00 Tuesday to 01:00 Wednesday
    expect(firstOverlap("X", lateTuesday, [day, wednesday])).toBe(early);
  });
});

describe("dropText", () => {
  const move = (over: Partial<Parameters<typeof dropText>[0]> = {}) => ({
    kind: "move" as const,
    title: "Gym",
    timing: timed("15:15", "16:15"),
    newDay: null,
    overlap: null,
    ...over,
  });

  it("move, same day, other day, 24h", () => {
    expect(dropText(move(), NY, "12h")).toBe("Moved Gym to 3:15pm");
    expect(dropText(move({ newDay: "2026-12-10" as LocalDate }), NY, "12h")).toBe(
      "Moved Gym to Thu 3:15pm",
    );
    expect(dropText(move(), NY, "24h")).toBe("Moved Gym to 15:15");
  });

  it("resize uses the end", () => {
    const t = timed("15:00", "16:00");
    expect(dropText(move({ kind: "resize", title: "Databases", timing: t }), NY, "12h")).toBe(
      "Databases now ends at 4pm",
    );
    expect(dropText(move({ kind: "resize", title: "", timing: t }), NY, "12h")).toBe(
      "It now ends at 4pm",
    );
  });

  it("untitled move, and the overlap note", () => {
    expect(dropText(move({ title: "", timing: timed("15:00", "16:00") }), NY, "12h")).toBe(
      "Moved it to 3pm",
    );
    const db = item("db", { title: "Databases" });
    expect(dropText(move({ overlap: db }), NY, "12h")).toBe(
      "Moved Gym to 3:15pm. It overlaps Databases.",
    );
    expect(dropText(move({ overlap: item("x", { title: "" }) }), NY, "12h")).toBe(
      "Moved Gym to 3:15pm. It overlaps (No title).",
    );
  });
  it("a repeating event's scope: every move and resize line, titled and untitled, with the overlap", () => {
    const thu = "2026-12-10" as LocalDate;
    const three = timed("15:00", "16:00");
    const lines = (kind: "move" | "resize", title: string, newDay: LocalDate | null) =>
      (["this", "following", "all"] as const).map((scope) =>
        dropText(move({ kind, title, timing: three, newDay }), NY, "12h", scope),
      );
    expect(lines("move", "Gym", null)).toEqual([
      "Moved Gym to 3pm",
      "Moved this and following Gym events to 3pm",
      "Moved all Gym events to 3pm",
    ]);
    expect(dropText(move({ newDay: thu }), NY, "12h", "all")).toBe(
      "Moved all Gym events to Thu 3:15pm",
    );
    expect(lines("move", "", null)).toEqual([
      "Moved it to 3pm",
      "Moved this and following events to 3pm",
      "Moved all events to 3pm",
    ]);
    expect(lines("resize", "Databases", null)).toEqual([
      "Databases now ends at 4pm",
      "This and following Databases events now end at 4pm",
      "All Databases events now end at 4pm",
    ]);
    expect(lines("resize", "", null)).toEqual([
      "It now ends at 4pm",
      "This and following events now end at 4pm",
      "All events now end at 4pm",
    ]);
    const db = item("db", { title: "Databases" });
    expect(dropText(move({ overlap: db }), NY, "12h", "following")).toBe(
      "Moved this and following Gym events to 3:15pm. It overlaps Databases.",
    );
    expect(
      dropText(move({ kind: "resize", title: "", timing: three, overlap: db }), NY, "12h", "all"),
    ).toBe("All events now end at 4pm. It overlaps Databases.");
  });
});
