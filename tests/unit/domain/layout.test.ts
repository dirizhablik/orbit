import { describe, expect, it } from "vitest";
import {
  bigItems,
  dayStats,
  layoutDay,
  minuteOfDay,
  nowState,
  timelineStart,
  weekSentence,
  type CalendarDay,
  type CalendarItem,
  type DayStats,
} from "@/modules/events/domain";
import { LocalDateSchema } from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";

const ny = zone("America/New_York");
const date = (value: string) => LocalDateSchema.parse(value);

let n = 0;
function item(title: string, timing: CalendarItem["timing"], extra: Partial<CalendarItem> = {}) {
  n += 1;
  return {
    key: `event:${n}`,
    kind: timing.kind === "due" ? "due" : "event",
    title,
    timing,
    lifeAreaId: null,
    source: "google",
    sourceName: "Personal",
    location: null,
    notes: null,
    busy: true,
    overdue: false,
    ...extra,
  } satisfies CalendarItem as CalendarItem;
}
const timed = (title: string, start: string, end: string, extra: Partial<CalendarItem> = {}) =>
  item(title, { kind: "timed", start: instant(start), end: instant(end) }, extra);
const day = (on: string, parts: Partial<Omit<CalendarDay, "date">> = {}): CalendarDay => ({
  date: date(on),
  allDay: [],
  timed: [],
  due: [],
  ...parts,
});

describe("minuteOfDay", () => {
  it("puts 09:00 at 540 on spring-forward, fall-back and normal days (America/New_York)", () => {
    expect(minuteOfDay(instant("2026-03-08T13:00:00Z"), date("2026-03-08"), ny)).toBe(540); // EDT
    expect(minuteOfDay(instant("2026-11-01T14:00:00Z"), date("2026-11-01"), ny)).toBe(540); // EST
    expect(minuteOfDay(instant("2026-11-04T14:00:00Z"), date("2026-11-04"), ny)).toBe(540);
  });

  it("3:00am on the spring-forward day sits at 180 (the skipped hour isn't drawn)", () => {
    expect(minuteOfDay(instant("2026-03-08T07:00:00Z"), date("2026-03-08"), ny)).toBe(180);
  });

  it("the second 1:30am on the fall-back day sits at 90", () => {
    expect(minuteOfDay(instant("2026-11-01T06:30:00Z"), date("2026-11-01"), ny)).toBe(90);
  });

  it("clamps instants before and after the day to 0 and 1440", () => {
    expect(minuteOfDay(instant("2026-11-04T03:00:00Z"), date("2026-11-04"), ny)).toBe(0);
    expect(minuteOfDay(instant("2026-11-05T06:00:00Z"), date("2026-11-04"), ny)).toBe(1440);
  });
});

describe("timelineStart", () => {
  it("is 480 unless an event starts earlier; 6:45am gives 360", () => {
    const nine = day("2026-11-04", {
      timed: [timed("Class", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z")],
    });
    const early = day("2026-11-05", {
      timed: [timed("Run", "2026-11-05T11:45:00Z", "2026-11-05T12:30:00Z")], // 6:45 EST
    });
    expect(timelineStart([nine], ny)).toBe(480);
    expect(timelineStart([nine, early], ny)).toBe(360);
    expect(timelineStart([], ny)).toBe(480);
  });
});

describe("layoutDay", () => {
  it("clips Fri 22:00–Sat 01:00 to 1320–1440 on Friday and 0–60 on Saturday", () => {
    const party = timed("Afterparty", "2026-11-07T03:00:00Z", "2026-11-07T06:00:00Z");
    const [fri] = layoutDay(day("2026-11-06", { timed: [party] }), ny);
    const [sat] = layoutDay(day("2026-11-07", { timed: [party] }), ny);
    expect(fri).toMatchObject({ startMinute: 1320, endMinute: 1440, lane: 0, lanes: 1 });
    expect(sat).toMatchObject({ startMinute: 0, endMinute: 60, lane: 0, lanes: 1 });
  });

  it("five events at 7pm get lanes 0–4 of 5; a separate 9am event has 1 lane", () => {
    const clubs = [1, 2, 3, 4, 5].map((k) =>
      timed(`Club ${k}`, "2026-11-05T00:00:00Z", "2026-11-05T01:00:00Z"),
    );
    const morning = timed("Class", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z");
    const blocks = layoutDay(day("2026-11-04", { timed: [morning, ...clubs] }), ny);
    const byTitle = Object.fromEntries(blocks.map((b) => [b.item.title, [b.lane, b.lanes]]));
    expect(byTitle).toEqual({
      Class: [0, 1],
      "Club 1": [0, 5],
      "Club 2": [1, 5],
      "Club 3": [2, 5],
      "Club 4": [3, 5],
      "Club 5": [4, 5],
    });
  });

  it("reuses a lane that frees up within the cluster", () => {
    const long = timed("Long", "2026-11-04T14:00:00Z", "2026-11-04T17:00:00Z"); // 9–12
    const a = timed("A", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z"); // 9–10
    const b = timed("B", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z"); // 10–11
    const blocks = layoutDay(day("2026-11-04", { timed: [a, b, long] }), ny);
    const byTitle = Object.fromEntries(blocks.map((x) => [x.item.title, [x.lane, x.lanes]]));
    expect(byTitle).toEqual({ Long: [0, 2], A: [1, 2], B: [1, 2] });
  });
});

describe("dayStats", () => {
  it("counts overlapping busy events once and ignores free (busy=false) ones", () => {
    const stats = dayStats(
      day("2026-11-04", {
        timed: [
          timed("Study", "2026-11-04T14:00:00Z", "2026-11-04T16:00:00Z"), // 9–11
          timed("Call", "2026-11-04T15:00:00Z", "2026-11-04T17:00:00Z"), // 10–12
          timed("Lunch hold", "2026-11-04T17:00:00Z", "2026-11-04T18:00:00Z", { busy: false }),
        ],
      }),
      ny,
      480,
    );
    expect(stats).toEqual({
      plannedMinutes: 180,
      freeMinutes: 960 - 180,
      heavy: false,
      open: false,
    });
  });

  it("10h planned is heavy, 1h59m is open, 2h is neither", () => {
    const span = (end: string) =>
      dayStats(
        day("2026-11-04", { timed: [timed("Block", "2026-11-04T13:00:00Z", end)] }), // from 8:00
        ny,
        480,
      );
    expect(span("2026-11-04T23:00:00Z")).toMatchObject({ plannedMinutes: 600, heavy: true });
    expect(span("2026-11-04T14:59:00Z")).toMatchObject({ plannedMinutes: 119, open: true });
    expect(span("2026-11-04T15:00:00Z")).toMatchObject({ heavy: false, open: false });
  });

  it("on the spring-forward day, planned is real minutes and free is 16 real hours from 8am", () => {
    const early = timed("Early shift", "2026-03-08T07:00:00Z", "2026-03-08T09:00:00Z"); // 3–5am EDT
    const stats = dayStats(day("2026-03-08", { timed: [early] }), ny, 480);
    expect(stats.plannedMinutes).toBe(120);
    expect(stats.freeMinutes).toBe(960);
  });

  it("an event from Fri 10pm to Sat 1am counts 120 minutes on Friday and 60 on Saturday", () => {
    const late = timed("Show", "2026-11-07T03:00:00Z", "2026-11-07T06:00:00Z");
    expect(dayStats(day("2026-11-06", { timed: [late] }), ny, 480).plannedMinutes).toBe(120);
    expect(dayStats(day("2026-11-07", { timed: [late] }), ny, 0).plannedMinutes).toBe(60);
  });

  it("on the fall-back day, planned is real minutes and free stays within the timeline", () => {
    // 01:00–02:00 EDT, then 01:00–02:00 EST: two real hours before the timeline starts.
    const night = timed("Night shift", "2026-11-01T05:00:00Z", "2026-11-01T07:00:00Z");
    const stats = dayStats(day("2026-11-01", { timed: [night] }), ny, 60);
    expect(stats.plannedMinutes).toBe(120);
    // The timeline runs from the first 1:00am to midnight: 24 real hours on this 25-hour day.
    expect(stats.freeMinutes).toBe(1440 - 120);
  });
});

describe("weekSentence", () => {
  const stats = (heavy: boolean, open: boolean): DayStats => ({
    plannedMinutes: 0,
    freeMinutes: 0,
    heavy,
    open,
  });
  // Mon Nov 30 – Sun Dec 6, 2026.
  const week = (flags: Array<[boolean, boolean]>) =>
    flags.map(([heavy, open], i) => ({
      date: date(`2026-${i === 0 ? "11-30" : `12-0${i}`}`),
      stats: stats(heavy, open),
    }));
  const none: [boolean, boolean] = [false, false];

  it("names two heavy days and one open day", () => {
    const days = week([none, [true, false], none, [true, false], none, none, [false, true]]);
    expect(weekSentence(days)).toBe("Tuesday and Thursday are heavy. Sunday is open.");
  });

  it("one heavy day", () => {
    expect(weekSentence(week([[true, false], none, none, none, none, none, none]))).toBe(
      "Monday is heavy.",
    );
  });

  it("three open days", () => {
    const o: [boolean, boolean] = [false, true];
    expect(weekSentence(week([none, none, none, none, o, o, o]))).toBe(
      "Friday, Saturday and Sunday are open.",
    );
  });

  it("no heavy and no open days gives no line", () => {
    expect(weekSentence(week([none, none, none, none, none, none, none]))).toBe("");
  });
});

describe("bigItems", () => {
  it("keeps a final, a multi-day trip, a due item; drops a lecture", () => {
    const final = timed("Linear Algebra final", "2026-11-04T19:00:00Z", "2026-11-04T21:00:00Z");
    const lecture = timed("Lecture", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z");
    const trip = item("Fall break trip", {
      kind: "all_day",
      startDate: date("2026-11-03"),
      endDate: date("2026-11-06"),
    });
    const due = item("Problem set 6", { kind: "due", at: null, date: date("2026-11-04") });
    const open = timed("Taekwondo regional open", "2026-11-04T12:15:00Z", "2026-11-04T20:00:00Z");
    const big = bigItems(
      day("2026-11-04", { allDay: [trip], timed: [lecture, open, final], due: [due] }),
    );
    expect(big.map((x) => x.title)).toEqual([
      "Problem set 6",
      "Fall break trip",
      "Taekwondo regional open",
      "Linear Algebra final",
    ]);
  });

  it("keeps a timed event lasting into another day", () => {
    const retreat = timed("Club retreat", "2026-11-06T22:00:00Z", "2026-11-08T18:00:00Z");
    expect(bigItems(day("2026-11-06", { timed: [retreat] })).map((x) => x.title)).toEqual([
      "Club retreat",
    ]);
  });
});

describe("nowState", () => {
  const today = day("2026-11-04", {
    timed: [
      timed("Study", "2026-11-04T14:00:00Z", "2026-11-04T17:30:00Z"), // 9–12:30
      timed("Hold", "2026-11-04T18:00:00Z", "2026-11-04T18:30:00Z", { busy: false }),
      timed("Final", "2026-11-04T19:00:00Z", "2026-11-04T21:00:00Z"), // 2–4pm
    ],
  });

  it("inside a block gives title, end and progress", () => {
    const state = nowState(today, Date.parse("2026-11-04T15:45:00Z")); // 10:45, half of 3.5h
    expect(state).toEqual({
      current: { title: "Study", end: "2026-11-04T17:30:00Z", progress: 0.5 },
      next: { title: "Final", start: "2026-11-04T19:00:00Z" },
    });
  });

  it("between blocks gives free until the next start", () => {
    const state = nowState(today, Date.parse("2026-11-04T18:10:00Z"));
    expect(state).toEqual({
      current: null,
      freeUntil: "2026-11-04T19:00:00Z",
      next: { title: "Final", start: "2026-11-04T19:00:00Z" },
    });
  });

  it("after the last gives next null", () => {
    expect(nowState(today, Date.parse("2026-11-04T22:00:00Z"))).toEqual({
      current: null,
      freeUntil: null,
      next: null,
    });
  });
});
