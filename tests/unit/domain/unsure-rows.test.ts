import { describe, expect, it } from "vitest";
import { unsureRows } from "@/modules/area-guess/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import { EventIdSchema, LifeAreaIdSchema, LocalDateSchema } from "@/modules/shared/domain";
import { instant, makeArea, zone } from "../fixtures";

const ny = zone("America/New_York");
const date = (value: string) => LocalDateSchema.parse(value);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const GYM = makeArea({ id: LifeAreaIdSchema.parse(uuid(1)), name: "Gym" });
const SCHOOL = makeArea({ id: LifeAreaIdSchema.parse(uuid(2)), name: "School" });
const OLD = makeArea({
  id: LifeAreaIdSchema.parse(uuid(3)),
  name: "Old",
  archivedAt: instant("2026-01-01T00:00:00Z"),
});
const areas = [GYM, SCHOOL, OLD];

let n = 100;
function item(title: string, timing: CalendarItem["timing"], extra: Partial<CalendarItem> = {}) {
  n += 1;
  return {
    key: `event:${n}`,
    kind: "event",
    title,
    timing,
    lifeAreaId: GYM.id,
    alsoLifeAreaIds: [],
    areaGuess: "unsure",
    origin: null,
    sourceColor: null,
    location: null,
    notes: null,
    meetingLink: null,
    busy: true,
    ref: { kind: "event", id: EventIdSchema.parse(uuid(n)) },
    repeat: null,
    rule: null,
    firstOfSeries: false,
    overdue: false,
    task: null,
    ...extra,
  } satisfies CalendarItem as CalendarItem;
}
const timed = (title: string, start: string, extra: Partial<CalendarItem> = {}) =>
  item(
    title,
    {
      kind: "timed",
      start: instant(start),
      end: instant(new Date(Date.parse(start) + 3_600_000).toISOString()),
    },
    extra,
  );
const day = (on: string, timedItems: CalendarItem[], allDay: CalendarItem[] = []): CalendarDay => ({
  date: date(on),
  allDay,
  timed: timedItems,
  due: [],
});

describe("unsureRows", () => {
  it("lists every unsure event newest first, with the guess (the card shows 3 and counts the rest)", () => {
    const days = [
      day("2026-12-04", [timed("Run", "2026-12-04T15:00:00Z")]),
      day("2026-12-10", [timed("Lecture", "2026-12-10T15:00:00Z", { lifeAreaId: SCHOOL.id })]),
      day("2026-12-12", [timed("Swim", "2026-12-12T15:00:00Z")]),
      day("2026-12-15", [timed("Lift", "2026-12-15T15:00:00Z")]),
    ];
    const rows = unsureRows(days, areas, date("2026-12-04"), ny);
    expect(rows.map((r) => r.title)).toEqual(["Lift", "Swim", "Lecture", "Run"]);
    expect(rows[2]).toMatchObject({ guessAreaId: SCHOOL.id, guessAlsoIds: [] });
  });

  it("only unsure guesses: confident, none and user-set (null) aren't asked", () => {
    const days = [
      day("2026-12-10", [
        timed("A", "2026-12-10T14:00:00Z", { areaGuess: "confident" }),
        timed("B", "2026-12-10T15:00:00Z", { areaGuess: "none" }),
        timed("C", "2026-12-10T16:00:00Z", { areaGuess: null }),
        timed("D", "2026-12-10T17:00:00Z"),
      ]),
    ];
    expect(unsureRows(days, areas, date("2026-12-04"), ny).map((r) => r.title)).toEqual(["D"]);
  });

  it("asks a series once, by its id, at its newest occurrence", () => {
    const seriesId = EventIdSchema.parse(uuid(900));
    const occurrence = (start: string) =>
      timed("Practice", start, {
        ref: { kind: "occurrence", seriesId, originalStart: instant(start) },
      });
    const days = [
      day("2026-12-08", [occurrence("2026-12-08T15:00:00Z")]),
      day("2026-12-11", [timed("Talk", "2026-12-11T15:00:00Z")]),
      day("2026-12-15", [occurrence("2026-12-15T15:00:00Z")]),
    ];
    const rows = unsureRows(days, areas, date("2026-12-04"), ny);
    expect(rows.map((r) => [r.title, r.eventId === seriesId])).toEqual([
      ["Practice", true],
      ["Talk", false],
    ]);
  });

  it("a multi-day event listed on several days is one row", () => {
    const trip = item("Trip", {
      kind: "all_day",
      startDate: date("2026-12-10"),
      endDate: date("2026-12-12"),
    });
    const days = [day("2026-12-10", [], [trip]), day("2026-12-11", [], [trip])];
    expect(unsureRows(days, areas, date("2026-12-04"), ny)).toHaveLength(1);
  });

  it("orders an all-day event by its local midnight, in the profile zone", () => {
    // 00:30 EST on the 10th is 05:30Z, after the all-day event's 05:00Z midnight.
    const days = [
      day(
        "2026-12-10",
        [timed("Early", "2026-12-10T05:30:00Z")],
        [
          item("Holiday", {
            kind: "all_day",
            startDate: date("2026-12-10"),
            endDate: date("2026-12-11"),
          }),
        ],
      ),
    ];
    expect(unsureRows(days, areas, date("2026-12-04"), ny).map((r) => r.title)).toEqual([
      "Early",
      "Holiday",
    ]);
  });

  it("starts at local midnight of `from` on the spring-forward day", () => {
    // 2026-03-08 in New York starts at 05:00Z (EST); clocks jump at 2am.
    const days = [
      day("2026-03-07", [timed("Before", "2026-03-08T04:59:00Z")]),
      day("2026-03-08", [timed("At", "2026-03-08T05:00:00Z")]),
    ];
    expect(unsureRows(days, areas, date("2026-03-08"), ny).map((r) => r.title)).toEqual(["At"]);
  });

  it("skips a guess that is archived or missing, and drops an archived also guess", () => {
    const days = [
      day("2026-12-10", [
        timed("Archived", "2026-12-10T14:00:00Z", { lifeAreaId: OLD.id }),
        timed("Missing", "2026-12-10T15:00:00Z", { lifeAreaId: null }),
        timed("Both", "2026-12-10T16:00:00Z", { alsoLifeAreaIds: [SCHOOL.id] }),
        timed("Old also", "2026-12-10T17:00:00Z", { alsoLifeAreaIds: [OLD.id] }),
      ]),
    ];
    expect(unsureRows(days, areas, date("2026-12-04"), ny)).toEqual([
      expect.objectContaining({ title: "Old also", guessAreaId: GYM.id, guessAlsoIds: [] }),
      expect.objectContaining({ title: "Both", guessAreaId: GYM.id, guessAlsoIds: [SCHOOL.id] }),
    ]);
  });
});
