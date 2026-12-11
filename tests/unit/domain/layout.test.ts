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
  type PlacedBlock,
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
    origin: { provider: "google", calendarName: "Personal" },
    sourceColor: null,
    location: null,
    notes: null,
    busy: true,
    overdue: false,
    task: null,
    ref: null,
    repeat: null,
    rule: null,
    firstOfSeries: false,
    alsoLifeAreaId: null,
    areaGuess: null,
    meetingLink: null,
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
  const box = (blocks: PlacedBlock[]) =>
    Object.fromEntries(
      blocks.map((b) => [b.item.title, [+b.left.toFixed(3), +b.width.toFixed(3)]]),
    );

  it("clips Fri 22:00–Sat 01:00 to 1320–1440 on Friday and 0–60 on Saturday", () => {
    const party = timed("Afterparty", "2026-11-07T03:00:00Z", "2026-11-07T06:00:00Z");
    const [fri] = layoutDay(day("2026-11-06", { timed: [party] }), ny);
    const [sat] = layoutDay(day("2026-11-07", { timed: [party] }), ny);
    expect(fri).toMatchObject({ startMinute: 1320, endMinute: 1440, left: 0, width: 1 });
    expect(sat).toMatchObject({ startMinute: 0, endMinute: 60, left: 0, width: 1 });
  });

  it("five events at 7pm sit side by side in fifths; a separate 9am event is full width", () => {
    const clubs = [1, 2, 3, 4, 5].map((k) =>
      timed(`Club ${k}`, "2026-11-05T00:00:00Z", "2026-11-05T01:00:00Z"),
    );
    const morning = timed("Class", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z");
    expect(box(layoutDay(day("2026-11-04", { timed: [morning, ...clubs] }), ny))).toEqual({
      Class: [0, 1],
      "Club 1": [0, 0.2],
      "Club 2": [0.2, 0.2],
      "Club 3": [0.4, 0.2],
      "Club 4": [0.6, 0.2],
      "Club 5": [0.8, 0.2],
    });
  });

  it("events starting 40 minutes apart sit side by side, so the first one's title stays visible", () => {
    // Fri: CS3200 9:50–11:30, Date 10:30–12:00.
    const cs = timed("CS3200", "2026-12-04T14:50:00Z", "2026-12-04T16:30:00Z");
    const date = timed("Date", "2026-12-04T15:30:00Z", "2026-12-04T17:00:00Z");
    expect(box(layoutDay(day("2026-12-04", { timed: [date, cs] }), ny))).toEqual({
      CS3200: [0, 0.5],
      Date: [0.5, 0.5],
    });
  });

  it("an event starting an hour or more into another sits on top of it, indented; the first keeps full width", () => {
    // Mon: NLP 2:50–4:30pm, Studying 4–7pm.
    const nlp = timed("NLP", "2026-11-30T19:50:00Z", "2026-11-30T21:30:00Z");
    const study = timed("Studying", "2026-11-30T21:00:00Z", "2026-12-01T00:00:00Z");
    expect(box(layoutDay(day("2026-11-30", { timed: [study, nlp] }), ny))).toEqual({
      NLP: [0, 1],
      Studying: [0.12, 0.88],
    });
  });

  it("indents again for each level of overlap, and later starts come later so they draw on top", () => {
    // Tue: Gym 12–2:30, two classes 1:35–3:15, Studying 3–6:30.
    const gym = timed("Gym", "2026-12-01T17:00:00Z", "2026-12-01T19:30:00Z");
    const db = timed("Databases", "2026-12-01T18:35:00Z", "2026-12-01T20:15:00Z");
    const cs = timed("CS3200", "2026-12-01T18:35:00Z", "2026-12-01T20:15:00Z");
    const study = timed("Studying", "2026-12-01T20:00:00Z", "2026-12-01T23:30:00Z");
    const blocks = layoutDay(day("2026-12-01", { timed: [study, cs, db, gym] }), ny);
    expect(box(blocks)).toEqual({
      Gym: [0, 1],
      CS3200: [0.12, 0.44], // identical times keep their given order
      Databases: [0.56, 0.44],
      Studying: [0.24, 0.76],
    });
    expect(blocks.map((b) => b.item.title).at(-1)).toBe("Studying");
  });

  it("a block grows right into lanes that are free for its whole time", () => {
    // Y 9–10, X 9–9:20, W 9–9:15, Z 9:25–10:30: Z reuses X's lane and W's lane is free by then.
    const y = timed("Y", "2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z");
    const x = timed("X", "2026-11-04T14:00:00Z", "2026-11-04T14:20:00Z");
    const w = timed("W", "2026-11-04T14:00:00Z", "2026-11-04T14:15:00Z");
    const z = timed("Z", "2026-11-04T14:25:00Z", "2026-11-04T15:30:00Z");
    expect(box(layoutDay(day("2026-11-04", { timed: [z, w, x, y] }), ny))).toEqual({
      Y: [0, 0.333],
      X: [0.333, 0.333],
      W: [0.667, 0.333],
      Z: [0.333, 0.667],
    });
  });

  it("an event inside a longer one that started earlier sits on its right half; the longer keeps full width", () => {
    // Tue: FRIENDSGIVING 6:25–10:30pm, Tkd practice 7–8:15pm.
    const party = timed("Friendsgiving", "2026-11-24T23:25:00Z", "2026-11-25T03:30:00Z");
    const tkd = timed("Tkd", "2026-11-25T00:00:00Z", "2026-11-25T01:15:00Z");
    expect(box(layoutDay(day("2026-11-24", { timed: [tkd, party] }), ny))).toEqual({
      Friendsgiving: [0, 1],
      Tkd: [0.5, 0.5],
    });
  });

  it("an event overlapping one on a right half steps right from that half", () => {
    // Wed: Activate 5–10:30pm, Sparring 7–8:30pm, VSA 8:15–9:45pm.
    const activate = timed("Activate", "2026-11-25T22:00:00Z", "2026-11-26T03:30:00Z");
    const sparring = timed("Sparring", "2026-11-26T00:00:00Z", "2026-11-26T01:30:00Z");
    const vsa = timed("VSA", "2026-11-26T01:15:00Z", "2026-11-26T02:45:00Z");
    expect(box(layoutDay(day("2026-11-25", { timed: [vsa, sparring, activate] }), ny))).toEqual({
      Activate: [0, 1],
      Sparring: [0.5, 0.5],
      VSA: [0.62, 0.38],
    });
  });

  it("an event inside another but starting at the same time sits beside it", () => {
    // Wed: Gym 2:50–5pm, NLP 2:50–4:30pm.
    const gym = timed("Gym", "2026-11-25T19:50:00Z", "2026-11-25T22:00:00Z");
    const nlp = timed("NLP", "2026-11-25T19:50:00Z", "2026-11-25T21:30:00Z");
    expect(box(layoutDay(day("2026-11-25", { timed: [nlp, gym] }), ny))).toEqual({
      Gym: [0, 0.5],
      NLP: [0.5, 0.5],
    });
  });

  it("stops stepping right at 0.62, so a block keeps over a third of the column", () => {
    const chain = [0, 1, 2, 3, 4, 5, 6].map((k) =>
      timed(`L${k}`, `2026-11-04T${12 + k}:00:00Z`, `2026-11-04T${17 + k}:00:00Z`),
    );
    const left = layoutDay(day("2026-11-04", { timed: chain }), ny).map((b) => +b.left.toFixed(2));
    expect(left).toEqual([0, 0.12, 0.24, 0.36, 0.48, 0.6, 0.62]);
  });
});

describe("layoutDay title room", () => {
  const room = (blocks: PlacedBlock[]) =>
    Object.fromEntries(blocks.map((b) => [b.item.title, +b.titleRoom.toFixed(2)]));

  it("a block drawn over an earlier one's first hour limits that one's title to the space left of it", () => {
    // Tue: FRIENDSGIVING 6:25–10:30pm, Tkd 7–8:15pm on its right half.
    const party = timed("Friendsgiving", "2026-11-24T23:25:00Z", "2026-11-25T03:30:00Z");
    const tkd = timed("Tkd", "2026-11-25T00:00:00Z", "2026-11-25T01:15:00Z");
    expect(room(layoutDay(day("2026-11-24", { timed: [tkd, party] }), ny))).toEqual({
      Friendsgiving: 0.5,
      Tkd: 1,
    });
  });

  it("a block starting an hour or more later, or in the lane beside, leaves the title whole", () => {
    // Tue: Gym 12–2:30, two classes 1:35–3:15 side by side.
    const gym = timed("Gym", "2026-12-01T17:00:00Z", "2026-12-01T19:30:00Z");
    const db = timed("Databases", "2026-12-01T18:35:00Z", "2026-12-01T20:15:00Z");
    const cs = timed("CS3200", "2026-12-01T18:35:00Z", "2026-12-01T20:15:00Z");
    expect(room(layoutDay(day("2026-12-01", { timed: [cs, db, gym] }), ny))).toEqual({
      Gym: 1,
      CS3200: 1,
      Databases: 1,
    });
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
