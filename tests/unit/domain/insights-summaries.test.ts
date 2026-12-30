import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE, offRanges } from "@/modules/basics/domain";
import { addDays, type CalendarDay, type CalendarItem } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import type { Task } from "@/modules/tasks/domain";
import {
  areaDetail,
  areaList,
  historyWeeks,
  meSummary,
  slippingRows,
  type History,
  type Span,
} from "@/modules/insights/domain";
import type { LifeArea, Person } from "@/modules/life-areas/domain";
import type {
  HabitId,
  Instant,
  LifeAreaId,
  LocalDate,
  PersonId,
  TaskId,
  TimeZoneId,
  UserId,
} from "@/modules/shared/domain";

const UTC = "UTC" as TimeZoneId;
const GYM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const FRIENDS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LifeAreaId;
const OLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;
const LONG_AGO = at("2026-01-01T00:00:00.000Z");

// Thursday; Monday weeks: full weeks 2026-10-12 … 2026-11-30, this week 2026-12-07.
const TODAY = d("2026-12-10");
const NOW = at("2026-12-10T10:00:00.000Z");
const WEEKS = historyWeeks(TODAY, "monday");

const area = (id: LifeAreaId, name: string, sortOrder: number, archived = false): LifeArea => ({
  id,
  ownerId: "00000000-0000-4000-8000-000000000001" as UserId,
  createdAt: LONG_AGO,
  updatedAt: LONG_AGO,
  name: name as LifeArea["name"],
  kind: "custom",
  color: sortOrder === 0 ? "#2e9e6a" : "#7a63d6",
  description: null,
  weight: 5,
  counts: true,
  sortOrder,
  archivedAt: archived ? LONG_AGO : null,
});

let n = 0;
const habit = (title: string, over: Partial<Habit> = {}): Habit => ({
  id: `cccccccc-cccc-4ccc-8ccc-${String(++n).padStart(12, "0")}` as HabitId,
  lifeAreaId: GYM,
  title: title as Habit["title"],
  cadence: { kind: "per_week", times: 3 },
  counting: "events",
  keyword: null,
  active: true,
  createdAt: LONG_AGO,
  ...over,
});
const person = (name: string, over: Partial<Person> = {}): Person => ({
  id: `dddddddd-dddd-4ddd-8ddd-${String(++n).padStart(12, "0")}` as PersonId,
  lifeAreaId: GYM,
  name: name as Person["name"],
  everyDays: 7,
  lastSeenOn: null,
  createdAt: LONG_AGO,
  ...over,
});
const span = (
  date: string,
  title: string,
  areaId: LifeAreaId | null = GYM,
  minutes = 60,
): Span => ({
  key: `event:${++n}`,
  title,
  lifeAreaId: areaId,
  alsoLifeAreaIds: [],
  busy: true,
  kind: "event",
  start: at(`${date}T08:00:00.000Z`),
  end: new Date(Date.parse(`${date}T08:00:00.000Z`) + minutes * 60_000).toISOString() as Instant,
  date: d(date),
});
const item = (start: string, title: string, areaId: LifeAreaId = GYM): CalendarItem => ({
  key: `item:${++n}`,
  kind: "event",
  title,
  timing: {
    kind: "timed",
    start: at(start),
    end: new Date(Date.parse(start) + 3_600_000).toISOString() as Instant,
  },
  lifeAreaId: areaId,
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
  alsoLifeAreaIds: [],
  areaGuess: null,
  overdue: false,
  task: null,
});
const task = (title: string, over: Partial<Task> = {}): Task => ({
  id: `eeeeeeee-eeee-4eee-8eee-${String(++n).padStart(12, "0")}` as TaskId,
  title,
  lifeAreaId: GYM,
  estimateMinutes: null,
  due: { kind: "date", date: d("2026-12-11"), timeZone: UTC },
  status: "todo",
  completedAt: null,
  source: "orbit",
  calendarSourceId: null,
  externalId: null,
  block: null,
  createdAt: LONG_AGO,
  ...over,
});
const day = (date: string, timed: CalendarItem[]): CalendarDay => ({
  date: d(date),
  allDay: [],
  timed,
  due: [],
});

function history(over: Partial<History> = {}): History {
  return {
    zone: UTC,
    weekStartsOn: "monday",
    now: NOW,
    today: TODAY,
    weeks: WEEKS,
    past: [],
    upcoming: [],
    days: [],
    areas: [area(GYM, "Gym", 0), area(OLD, "Reading", 1, true)],
    habits: [],
    checkoffs: [],
    people: [],
    checklist: [],
    completed: [],
    open: [],
    routine: DEFAULT_ROUTINE,
    overrides: [],
    sleepOverrides: [],
    log: [],
    hidden: new Set(),
    busy: [],
    off: offRanges(DEFAULT_ROUTINE),
    ...over,
  };
}

describe("archived areas and paused habits (Review Focus 5)", () => {
  // "Book club" every one of the last 6 full weeks in the archived area: 3h last week.
  const bookClub = WEEKS.slice(2, 8).map((w) => span(w.start, "Book club", OLD, 180));
  const read = habit("Read", { lifeAreaId: OLD, keyword: "chapter" });
  const swim = habit("Swim", { active: false });
  const ana = person("Ana", { lifeAreaId: OLD });
  const h = history({ past: bookClub, habits: [read, swim], people: [ana] });

  it("leaves Slipping", () => {
    expect(slippingRows(h)).toEqual([]);
  });
  it("leaves Goals", () => {
    expect(meSummary(h).goals).toEqual([]);
  });
  it("leaves Track it", () => {
    expect(areaDetail(h, OLD)?.track).toBeNull();
    // The same events in a live area would be offered.
    const live = history({ ...h, areas: [area(GYM, "Gym", 0), area(OLD, "Reading", 1)] });
    expect(areaDetail(live, OLD)?.track).toMatchObject({ title: "Book club", weeks: 6 });
  });
  it("still shows its past hours in trends and the heatmap, not in the list", () => {
    const me = meSummary(h);
    const trend = me.trends.find((t) => t.areaId === OLD);
    expect(trend?.weekly).toHaveLength(8);
    expect(trend?.weekly.at(-1)).toBe(180);
    expect(me.heat.map((r) => [r.areaId, r.label])).toEqual([[OLD, "Reading"]]);
    expect(areaList(h).map((r) => r.area.id)).toEqual([GYM]);
  });
  it("is left out of trends and bars when it has no hours", () => {
    const me = meSummary(history());
    expect(me.trends).toEqual([]);
    expect(me.bars).toEqual([]);
    expect(me.heat).toEqual([]);
    expect(me.lead).toBe("Nothing on your calendar this week yet.");
    expect(me.enoughHistory).toBe(false);
  });
});

describe("slippingRows", () => {
  it("gives two slipping habits different slots, most overdue first", () => {
    const gym = habit("Gym"); // last 9 days ago
    const cardio = habit("Cardio", { keyword: "run" }); // never: from the window's start
    const rows = slippingRows(
      history({ habits: [gym, cardio], past: [span("2026-12-01", "Gym")] }),
    );
    expect(rows.map((r) => [r.title, r.days])).toEqual([
      ["run", 59],
      ["Gym", 9],
    ]);
    expect(rows[0]!.slot).toBe("2026-12-10T10:00:00Z");
    expect(rows[1]!.slot).toBe("2026-12-10T11:00:00Z");
    expect(rows[0]!.id).toBe(`slip:habit:${cardio.id}`);
  });
  it("titles the block with the keyword as typed only when the title lacks it", () => {
    const rows = slippingRows(
      history({
        habits: [habit("Cardio", { keyword: "run" }), habit("Morning Run", { keyword: "run" })],
      }),
    );
    expect(rows.map((r) => r.title).sort()).toEqual(["Morning Run", "run"]);
  });
  it("drops a slot more than 7 days out", () => {
    const busy = [{ start: NOW, end: at("2026-12-19T00:00:00.000Z") }];
    const [row] = slippingRows(history({ habits: [habit("Gym")], busy }));
    expect(row!.slot).toBeNull();
  });
  it("gives check-off-only habits no slot, a person 60 minutes, and skips the planned", () => {
    const stretch = habit("Stretch", { counting: "checkoff" });
    const ana = person("Ana", { lastSeenOn: d("2026-11-20") });
    const sam = person("Sam", { lastSeenOn: d("2026-11-20") });
    const rows = slippingRows(
      history({
        habits: [stretch],
        people: [ana, sam],
        upcoming: [span("2026-12-12", "Dinner with Sam")],
      }),
    );
    expect(rows.map((r) => [r.title, r.checkoffOnly, r.minutes, r.slot !== null])).toEqual([
      ["Stretch", true, 60, false],
      ["See Ana", false, 60, true],
    ]);
  });
  it("labels a row with the habit's title or the person's name; title stays the block's", () => {
    const rows = slippingRows(
      history({
        habits: [habit("Cardio", { keyword: "run" })],
        people: [person("Ana", { lastSeenOn: d("2026-11-20") })],
      }),
    );
    expect(rows.map((r) => [r.title, r.label])).toEqual([
      ["run", "Cardio"],
      ["See Ana", "Ana"],
    ]);
  });
  it("offers Done today to habits that count check-offs, alone or with events", () => {
    const rows = slippingRows(
      history({
        habits: [
          habit("Events", { counting: "events" }),
          habit("Both", { counting: "both" }),
          habit("Checks", { counting: "checkoff" }),
        ],
      }),
    );
    const by = Object.fromEntries(rows.map((r) => [r.label, [r.checkoff, r.checkoffOnly]]));
    expect(by).toEqual({
      Events: [false, false],
      Both: [true, false],
      Checks: [true, true],
    });
  });
  it("hides dismissed rows and keeps at most 5", () => {
    const habits = Array.from({ length: 7 }, (_, i) => habit(`H${i}`));
    const h = history({ habits });
    expect(slippingRows(h)).toHaveLength(5);
    const rows = slippingRows(h, new Set([`slip:habit:${habits[0]!.id}`]));
    expect(rows.map((r) => r.title)).not.toContain("H0");
    expect(rows).toHaveLength(5);
  });
});

describe("areaDetail", () => {
  it("third is the slipping habit with its days", () => {
    const h = history({ habits: [habit("Gym")], past: [span("2026-12-01", "Gym")] });
    const note = { kind: "slipping", title: "Gym", days: 9, never: false };
    expect(areaDetail(h, GYM)?.third).toEqual(note);
    expect(areaList(h)[0]!.note).toEqual(note);
    expect(areaDetail(h, GYM)?.status).toBe("Gym last happened 9 days ago.");
  });
  it("a habit that never happened: measured from its creation, said as never", () => {
    const h = history({ habits: [habit("Read", { createdAt: at("2026-11-20T12:00:00.000Z") })] });
    const note = { kind: "slipping", title: "Read", days: 20, never: true };
    expect(areaDetail(h, GYM)?.third).toEqual(note);
    expect(areaList(h)[0]!.note).toEqual(note);
    expect(areaDetail(h, GYM)?.status).toBe("No Read in 20 days.");
  });
  it("a person never seen: measured from creation, said as never, in status and tile", () => {
    const ana = person("Ana", { createdAt: at("2026-11-20T12:00:00.000Z") });
    const h = history({ people: [ana] });
    expect(areaDetail(h, GYM)?.third).toEqual({
      kind: "slipping",
      title: "Ana",
      days: 20,
      never: true,
    });
    expect(areaDetail(h, GYM)?.status).toBe("No Ana in 20 days.");
  });
  it("comingUp drops due tasks after today + 15 days", () => {
    const on = (date: string) => ({ kind: "date" as const, date: d(date), timeZone: UTC });
    const h = history({
      open: [task("In", { due: on("2026-12-25") }), task("Out", { due: on("2026-12-26") })],
    });
    expect(areaDetail(h, GYM)!.comingUp.map((i) => i.title)).toEqual(["In"]);
  });
  it("comingUp holds the area's open Orbit tasks with a due date, once each", () => {
    const due = task("Apply to internship");
    const elsewhere = task("Elsewhere", { lifeAreaId: null });
    const past = task("Late", { due: { kind: "date", date: d("2026-12-09"), timeZone: UTC } });
    const canvas = task("From Canvas", { source: "canvas" });
    const blocked = task("Blocked", {
      block: {
        eventId: "ffffffff-ffff-4fff-8fff-ffffffffffff" as never,
        start: at("2026-12-11T09:00:00.000Z"),
        end: at("2026-12-11T10:00:00.000Z"),
      },
    });
    const block = {
      ...item("2026-12-11T09:00:00.000Z", "Blocked"),
      task: { id: blocked.id, done: false, blockStart: null, missed: false },
    };
    const event = item("2026-12-11T11:00:00.000Z", "Practice");
    const h = history({
      days: [day("2026-12-11", [block, event])],
      open: [due, elsewhere, past, canvas, blocked],
    });
    const items = areaDetail(h, GYM)!.comingUp;
    expect(items.map((i) => i.title)).toEqual(["Blocked", "Practice", "Apply to internship"]);
    expect(items[2]).toMatchObject({
      key: `task:${due.id}`,
      kind: "due",
      timing: { kind: "due", at: null, date: "2026-12-11" },
      lifeAreaId: GYM,
    });
  });
  it("comingUp holds at most 4 items from now, soonest first; third is the next one", () => {
    const before = item("2026-12-10T08:00:00.000Z", "Earlier");
    const later = [11, 12, 13, 14, 15].map((h) => item(`2026-12-11T${h}:00:00.000Z`, `At ${h}`));
    const other = item("2026-12-10T12:00:00.000Z", "Other area", OLD);
    const h = history({
      days: [day("2026-12-10", [before, other]), day("2026-12-11", [...later].reverse())],
    });
    const detail = areaDetail(h, GYM)!;
    expect(detail.comingUp.map((i) => i.title)).toEqual(["At 11", "At 12", "At 13", "At 14"]);
    expect(detail.third).toMatchObject({ kind: "next", title: "At 11" });
  });
  it("comingUp shows an event under its also-area", () => {
    const shared = { ...item("2026-12-11T11:00:00.000Z", "Climb", OLD), alsoLifeAreaIds: [GYM] };
    const h = history({ days: [day("2026-12-11", [shared])] });
    expect(areaDetail(h, GYM)!.comingUp.map((i) => i.title)).toEqual(["Climb"]);
  });
  it("lists habits with last days, today's check-off and squares; people with meta", () => {
    const gym = habit("Gym", { counting: "both" });
    const ana = person("Ana", { lastSeenOn: d("2026-12-07"), everyDays: 14 });
    const h = history({
      habits: [gym],
      people: [ana],
      past: [span("2026-12-08", "Gym")],
      checkoffs: [{ habitId: gym.id, date: TODAY }],
      upcoming: [span("2026-12-13", "Gym")],
    });
    const detail = areaDetail(h, GYM)!;
    expect(detail.habits[0]).toMatchObject({
      cadence: "3 times a week",
      lastDays: 0,
      checkedToday: true,
      planned: { title: "Gym", date: "2026-12-13" },
    });
    expect(detail.habits[0]!.squares).toHaveLength(9);
    expect(detail.people[0]).toMatchObject({
      meta: "Every 14 days. Last seen 3 days ago.",
      planned: null,
    });
  });
  it("is null for an unknown area", () => {
    expect(areaDetail(history(), "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" as LifeAreaId)).toBeNull();
  });
});

describe("a Gym + Friends event", () => {
  const past = [{ ...span("2026-12-08", "Climb", GYM, 60), alsoLifeAreaIds: [FRIENDS] }];
  const areas = [area(GYM, "Gym", 0), area(FRIENDS, "Friends", 1)];
  it("shows its hour on the Friends page", () => {
    expect(areaDetail(history({ past, areas }), FRIENDS)?.thisWeek).toBe(60);
  });
  it("a 1-hour event in Health and Friends adds 1h to both bars on Me", () => {
    const HEALTH = "00000000-0000-4000-8000-0000000000d1" as LifeAreaId;
    const p = [{ ...span("2026-12-08", "Walk", HEALTH, 60), alsoLifeAreaIds: [FRIENDS] }];
    const me = meSummary(
      history({ past: p, areas: [area(HEALTH, "Health", 0), ...areas.slice(1)] }),
    );
    expect(me.bars.map((b) => [b.areaId, b.thisWeek])).toEqual([
      [HEALTH, 60],
      [FRIENDS, 60],
    ]);
    expect(me.heat.map((r) => [r.areaId, r.buckets.morning])).toEqual([
      [HEALTH, 60],
      [FRIENDS, 60],
    ]);
  });
  it("with switched-off areas, keeps the counting extras and promotes the first to main", () => {
    const OFF1 = "00000000-0000-4000-8000-0000000000d2" as LifeAreaId;
    const HEALTH = "00000000-0000-4000-8000-0000000000d1" as LifeAreaId;
    const off = (id: LifeAreaId, name: string, o: number) => ({
      ...area(id, name, o),
      counts: false,
    });
    const as = [
      off(GYM, "Gym", 0),
      area(FRIENDS, "Friends", 1),
      area(HEALTH, "Health", 2),
      off(OFF1, "Sleep", 3),
    ];
    const past = [
      { ...span("2026-12-08", "Climb", GYM, 60), alsoLifeAreaIds: [FRIENDS, HEALTH] },
      { ...span("2026-12-09", "Study", HEALTH, 30), alsoLifeAreaIds: [OFF1, FRIENDS] },
    ];
    const bars = meSummary(history({ past, areas: as })).bars;
    expect(bars.map((b) => [b.areaId, b.thisWeek])).toEqual([
      [FRIENDS, 90],
      [HEALTH, 90],
    ]);
  });
});

describe("meSummary", () => {
  it("bars this week against the 6-week average, with No area only when non-zero", () => {
    const past = [
      ...WEEKS.slice(2, 8).map((w) => span(w.start, "Lift", GYM, 120)),
      span("2026-12-08", "Lift", GYM, 180),
      span("2026-12-09", "Errand", null, 30),
    ];
    const me = meSummary(history({ past, habits: [habit("Lift", { counting: "checkoff" })] }));
    expect(me.bars).toEqual([
      { areaId: GYM, name: "Gym", color: "#2e9e6a", thisWeek: 180, average: 120 },
      { areaId: null, name: "No area", color: null, thisWeek: 30, average: 0 },
    ]);
    expect(me.lead).toBe("Mostly Gym this week.");
    expect(me.goals.map((g) => [g.habit.title, g.color, g.cadence, g.squares.length])).toEqual([
      ["Lift", "#2e9e6a", "3 times a week", 9],
    ]);
    expect(me.enoughHistory).toBe(true);
  });
});

describe("a usual week so far", () => {
  // Wednesday 12:00 UTC: Monday and Friday each hold 10h in every past week.
  const wed = {
    ...history({ past: [] }),
    today: d("2026-12-09"),
    now: at("2026-12-09T12:00:00.000Z"),
  };
  it("caps each past week at the same weekday and time, so Friday is not counted yet", () => {
    const past = WEEKS.slice(2, 8).flatMap((w) => [
      span(w.start, "Mon", GYM, 600),
      span(addDays(w.start, 4), "Fri", GYM, 600),
    ]);
    const h = { ...wed, past };
    expect(meSummary(h).bars[0]!.average).toBe(600);
    expect(areaDetail(h, GYM)!.average).toBe(600);
  });
});

describe("areas that don't count", () => {
  const SLEEP = "00000000-0000-4000-8000-0000000000c1" as LifeAreaId;
  const COMMUTE = "00000000-0000-4000-8000-0000000000c2" as LifeAreaId;
  const off = (id: LifeAreaId, name: string, order: number) => ({
    ...area(id, name, order),
    counts: false,
  });
  const areas = [area(GYM, "Gym", 0), off(SLEEP, "Sleep", 1), off(COMMUTE, "Commute", 2)];
  // 56h so far this week: Mon Dec 7 to Wed Dec 9, 1120m each, all before now.
  const sleep = ["07", "08", "09"].map((day) => span(`2026-12-${day}`, "Sleep", SLEEP, 1120));
  const past = [...sleep, span("2026-12-08", "Lift", GYM, 60)];

  it("leaves them out of bars, trends, heat and the lead, and lists them as not counted", () => {
    const me = meSummary(history({ past, areas }));
    expect(me.bars.map((b) => b.areaId)).toEqual([GYM]);
    expect(me.trends.map((t) => t.areaId)).not.toContain(SLEEP);
    expect(me.heat.map((r) => r.areaId)).not.toContain(SLEEP);
    expect(me.lead).toBe("Mostly Gym this week.");
    expect(me.notCounted).toEqual([{ name: "Sleep", minutes: 3360 }]);
  });
  it("lists several in sort order, and nothing when none are off", () => {
    const more = [...past, span("2026-12-09", "Drive", COMMUTE, 300)];
    expect(meSummary(history({ past: more, areas })).notCounted.map((n) => n.name)).toEqual([
      "Sleep",
      "Commute",
    ]);
    expect(meSummary(history({ past, areas: [area(GYM, "Gym", 0)] })).notCounted).toEqual([]);
  });
  it("leaves a free event out of every bar, yet a habit with it is still kept", () => {
    const free = { ...span("2026-12-08", "Gym", GYM, 60), busy: false };
    const me = meSummary(
      history({
        past: [free],
        habits: [habit("Gym", { cadence: { kind: "per_week", times: 1 } })],
      }),
    );
    expect(me.bars).toEqual([]);
    expect(me.goals[0]!.squares.at(-1)).toBe(true);
  });
  it("lists a free off-area event, but not one that also has a counting area", () => {
    const free = { ...span("2026-12-07", "Sleep", SLEEP, 3360), busy: false };
    const shared = { ...span("2026-12-08", "Nap", SLEEP, 600), alsoLifeAreaIds: [GYM] };
    expect(meSummary(history({ past: [free, shared], areas })).notCounted).toEqual([
      { name: "Sleep", minutes: 3360 },
    ]);
  });
  it("gives an event in an off area and a counting one wholly to the counting one", () => {
    const shared = { ...span("2026-12-08", "Nap", SLEEP, 600), alsoLifeAreaIds: [GYM] };
    const me = meSummary(history({ past: [shared], areas }));
    expect(me.bars.map((b) => [b.areaId, b.thisWeek])).toEqual([[GYM, 600]]);
    expect(me.trends.map((t) => t.areaId)).not.toContain(SLEEP);
  });
  it("still sees Sam at a free dinner or an off-area event (spec §5), for the pattern and history", () => {
    const sam = person("Sam", { everyDays: 14 });
    // Weekly with Sam from the first full week: the only spans, so they also open the history gate.
    const dates = Array.from({ length: 8 }, (_, i) => addDays(WEEKS[0]!.start, 7 * i + 2));
    for (const seen of [
      (date: string) => ({ ...span(date, "Dinner with Sam", GYM, 90), busy: false }),
      (date: string) => span(date, "Drive with Sam", COMMUTE, 90),
    ]) {
      const me = meSummary(history({ past: dates.map(seen), areas, people: [sam] }));
      expect(me.enoughHistory).toBe(true);
      expect(me.patterns.map((p) => p.text)).toContain("You see Sam about every 7 days.");
      // Load patterns still read only what counts.
      expect(me.patterns.filter((p) => p.id.startsWith("when:"))).toEqual([]);
      expect(me.bars).toEqual([]);
    }
  });
  it("reads the late pattern off the placed nights; a Sleep event over a night takes it over", () => {
    const timed = (start: string, end: string, title: string) => ({
      ...item(start, title, SLEEP),
      timing: { kind: "timed" as const, start: at(start), end: at(end) },
    });
    const dates = ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
    // Class at 7:30 every day; the event runs from the evening of each listed date into the next morning.
    const build = (title: string, from: string, to: string) =>
      Array.from({ length: 8 }, (_, i) => addDays(d("2026-12-02"), i)).map((date) =>
        day(date, [
          timed(`${date}T07:30:00.000Z`, `${date}T09:00:00.000Z`, "Class"),
          ...(dates.includes(date)
            ? [timed(`${date}T${from}:00.000Z`, `${addDays(date, 1)}T${to}:00.000Z`, title)]
            : []),
        ]),
      );
    const gate = span(WEEKS[0]!.start, "Gate", GYM, 30); // enough history for patterns
    const ids = (days: CalendarDay[]) =>
      meSummary(history({ past: [gate], days, areas: [area(GYM, "Gym", 0)] })).patterns.map(
        (p) => p.id,
      );
    expect(ids(build("Party", "21:00", "02:00"))).toContain("late");
    expect(ids(build("Sleep", "22:00", "06:00"))).not.toContain("late");
  });
});
