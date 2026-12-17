import { describe, expect, it } from "vitest";
import { buildCalendar, type CalendarDay } from "@/modules/events/domain";
import type { EventOrigin, StoredEvent } from "@/modules/events/domain/stored-event";
import type { Task } from "@/modules/tasks/domain";
import {
  CalendarSourceIdSchema,
  EventIdSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TaskIdSchema,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { instant, makeArea, makeSource, makeTask, zone } from "../fixtures";

const chicago = zone("America/Chicago");
const newYork = zone("America/New_York");
const date = (value: string) => LocalDateSchema.parse(value);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const personal = makeSource({ id: CalendarSourceIdSchema.parse(uuid(101)) });
const shared = makeSource({ id: CalendarSourceIdSchema.parse(uuid(102)), name: "Shared" });

type Ev = StoredEvent & { origin: EventOrigin | null };
const originOf = (source: typeof personal): EventOrigin => ({
  provider: "google",
  calendarName: source.name,
  calendarSourceId: source.id,
});

let next = 0;
function timed(title: string, start: string, end: string, extra: Partial<Ev> = {}) {
  return event(
    title,
    { kind: "timed", start: instant(start), end: instant(end), timeZone: chicago },
    extra,
  );
}
function allDay(title: string, startDate: string, endDate: string, extra: Partial<Ev> = {}) {
  return event(
    title,
    { kind: "all_day", startDate: date(startDate), endDate: date(endDate) },
    extra,
  );
}
function event(title: string, timing: StoredEvent["timing"], extra: Partial<Ev>): Ev {
  next += 1;
  return {
    id: EventIdSchema.parse(uuid(next)),
    origin: originOf(personal),
    timing,
    title,
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    alsoLifeAreaId: null,
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    createdAt: instant("2026-01-01T00:00:00Z"),
    updatedAt: instant("2026-01-01T00:00:00Z"),
    ...extra,
  };
}
function task(title: string, due: Task["due"], extra: Partial<Task> = {}): Task {
  next += 1;
  return makeTask({
    id: TaskIdSchema.parse(uuid(next)),
    source: "canvas",
    calendarSourceId: personal.id,
    externalId: `event-assignment-${next}`,
    title,
    due,
    ...extra,
  });
}

function calendar(input: {
  events?: Ev[];
  series?: Ev[];
  exceptionKeys?: { recurringEventId: string; originalStart: string }[];
  tasks?: Task[];
  from: string;
  to: string;
  zone: TimeZoneId;
  sources?: (typeof personal)[];
  areas?: ReturnType<typeof makeArea>[];
  now?: string;
}): CalendarDay[] {
  return buildCalendar({
    events: input.events ?? [],
    series: input.series ?? [],
    exceptionKeys: input.exceptionKeys ?? [],
    tasks: input.tasks ?? [],
    sources: input.sources ?? [personal, shared],
    areas: input.areas ?? [],
    from: date(input.from),
    to: date(input.to),
    zone: input.zone,
    now: instant(input.now ?? "2026-01-01T00:00:00Z"),
  });
}
const items = (day: CalendarDay | undefined) =>
  day ? [...day.allDay, ...day.timed, ...day.due] : [];
const titlesByDay = (days: CalendarDay[]) =>
  Object.fromEntries(days.map((day) => [day.date, items(day).map((item) => item.title)]));
const startOf = (item: CalendarDay["timed"][number] | undefined) =>
  item?.timing.kind === "timed" ? item.timing.start : null;
const wallClock = (at: string | null, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(Date.parse(at ?? ""));

describe("buildCalendar: zones and DST", () => {
  it("a 9:00 Chicago event in the week DST ends shows at 10:00 for a New York viewer", () => {
    // DST ended in the US on 2026-11-01: 9:00 Chicago is 14:00Z before it and 15:00Z after.
    const before = timed("Standup", "2026-10-30T14:00:00Z", "2026-10-30T14:30:00Z");
    const after = timed("Standup", "2026-11-02T15:00:00Z", "2026-11-02T15:30:00Z");
    const days = calendar({
      events: [before, after],
      from: "2026-10-30",
      to: "2026-11-03",
      zone: newYork,
    });

    expect(days.map((day) => day.date)).toEqual([
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(titlesByDay(days)).toEqual({
      "2026-10-30": ["Standup"],
      "2026-10-31": [],
      "2026-11-01": [],
      "2026-11-02": ["Standup"],
    });
    for (const day of [days[0], days[3]]) {
      const [item] = day?.timed ?? [];
      expect(wallClock(startOf(item), newYork)).toBe("10:00");
      expect(wallClock(startOf(item), chicago)).toBe("09:00");
    }
  });

  it("a multi-day all-day event appears on each day it spans, honouring the exclusive end", () => {
    const trip = allDay("Fall break trip", "2026-11-05", "2026-11-08");
    const days = calendar({ events: [trip], from: "2026-11-04", to: "2026-11-09", zone: newYork });

    expect(titlesByDay(days)).toEqual({
      "2026-11-04": [],
      "2026-11-05": ["Fall break trip"],
      "2026-11-06": ["Fall break trip"],
      "2026-11-07": ["Fall break trip"],
      "2026-11-08": [],
    });
    expect(days[1]?.allDay[0]).toMatchObject({
      kind: "event",
      timing: { kind: "all_day", startDate: "2026-11-05", endDate: "2026-11-08" },
    });
  });

  it("an assignment due 23:59 local stays on its own day", () => {
    // 23:59 in Chicago on 6 Nov is 05:59Z on 7 Nov.
    const pset = task("Problem Set 7 [MATH-221-01]", {
      kind: "instant",
      at: instant("2026-11-07T05:59:00Z"),
    });
    const reading = task("Reading response", {
      kind: "date",
      date: date("2026-11-06"),
      timeZone: newYork,
    });
    const days = calendar({
      tasks: [pset, reading],
      from: "2026-11-06",
      to: "2026-11-08",
      zone: chicago,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-11-06": ["Problem Set 7 [MATH-221-01]", "Reading response"],
      "2026-11-07": [],
    });
    expect(days[0]?.due).toMatchObject([
      {
        kind: "due",
        timing: { kind: "due", at: "2026-11-07T05:59:00Z", date: "2026-11-06" },
        origin: { provider: "canvas", calendarName: "Canvas" },
      },
      {
        kind: "due",
        timing: { kind: "due", at: null, date: "2026-11-06" },
        origin: { provider: "canvas", calendarName: "Canvas" },
      },
    ]);
  });

  it("a timed event spanning midnight appears on each local day it touches", () => {
    const party = timed("Late show", "2026-11-03T04:00:00Z", "2026-11-03T06:00:00Z");
    const endsAtMidnight = timed("Evening class", "2026-11-03T04:00:00Z", "2026-11-03T05:00:00Z");
    const days = calendar({
      events: [party, endsAtMidnight],
      from: "2026-11-02",
      to: "2026-11-04",
      zone: newYork,
    });

    // In New York: Late show is 23:00-01:00; Evening class is 23:00-00:00 and ends at midnight.
    expect(titlesByDay(days)).toEqual({
      "2026-11-02": ["Late show", "Evening class"],
      "2026-11-03": ["Late show"],
    });
  });
  it("places items in the repeated hour and the last hour of the 25-hour fall-back day", () => {
    // 2026-11-01 in New York runs 04:00Z to 05:00Z on 2 November; 01:00-02:00 happens twice.
    const repeated = timed("Night shift", "2026-11-01T06:30:00Z", "2026-11-01T06:45:00Z"); // 01:30 EST
    const late = timed("Late call", "2026-11-02T04:30:00Z", "2026-11-02T04:45:00Z"); // 23:30 EST
    const days = calendar({
      events: [late, repeated],
      from: "2026-10-31",
      to: "2026-11-03",
      zone: newYork,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-10-31": [],
      "2026-11-01": ["Night shift", "Late call"],
      "2026-11-02": [],
    });
  });

  it("places items correctly on the 23-hour spring-forward day", () => {
    // 2026-03-08 in New York starts at 05:00Z and ends at 04:00Z on 9 March.
    const early = timed("Early run", "2026-03-08T07:30:00Z", "2026-03-08T08:00:00Z");
    const late = timed("Late call", "2026-03-09T03:30:00Z", "2026-03-09T04:30:00Z");
    const days = calendar({
      events: [early, late],
      from: "2026-03-08",
      to: "2026-03-10",
      zone: newYork,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-03-08": ["Early run", "Late call"],
      "2026-03-09": ["Late call"],
    });
  });
});

describe("buildCalendar", () => {
  it("hides due items from calendars that are not included", () => {
    const due = { kind: "date", date: date("2026-11-04"), timeZone: chicago } as const;
    const days = calendar({
      tasks: [task("Shown", due), task("Hidden", due, { calendarSourceId: shared.id })],
      sources: [personal, { ...shared, included: false }],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });
    expect(titlesByDay(days)).toEqual({ "2026-11-04": ["Shown"] });
  });

  it("an event carries its stored life area", () => {
    const gym = makeArea({ id: LifeAreaIdSchema.parse(uuid(301)), kind: "fitness" });
    const [day] = calendar({
      events: [
        timed("Gym", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", { lifeAreaId: gym.id }),
      ],
      areas: [gym],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });
    expect(day?.timed[0]?.lifeAreaId).toBe(gym.id);
  });

  it("an event the user sorted carries no guess, even a stale one", () => {
    const [day] = calendar({
      events: [
        timed("Set", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
          areaGuess: "unsure",
          areaSetByUser: true,
        }),
        timed("Guessed", "2026-11-04T17:00:00Z", "2026-11-04T18:00:00Z", { areaGuess: "unsure" }),
      ],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });
    expect(day?.timed.map((i) => i.areaGuess)).toEqual([null, "unsure"]);
  });

  it("cancelled and done items are hidden", () => {
    const due = { kind: "date", date: date("2026-11-04"), timeZone: chicago } as const;
    const days = calendar({
      events: [
        timed("Cancelled", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
          cancelled: true,
          recurringEventId: EventIdSchema.parse(uuid(990)),
          originalStart: instant("2026-11-04T15:00:00Z"),
        }),
        timed("Kept", "2026-11-04T17:00:00Z", "2026-11-04T18:00:00Z"),
      ],
      tasks: [
        task("Done", due, { status: "done" }),
        task("Dropped", due, { status: "cancelled" }),
        task("Open", due, { status: "in_progress" }),
      ],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(titlesByDay(days)).toEqual({ "2026-11-04": ["Kept", "Open"] });
  });

  it("days with nothing are present and empty", () => {
    const empty = { allDay: [], timed: [], due: [] };
    expect(calendar({ from: "2026-12-30", to: "2027-01-02", zone: chicago })).toEqual([
      { date: "2026-12-30", ...empty },
      { date: "2026-12-31", ...empty },
      { date: "2027-01-01", ...empty },
    ]);
    expect(calendar({ from: "2026-12-30", to: "2026-12-30", zone: chicago })).toEqual([]);
  });

  it("puts all-day, timed and due items in their own buckets", () => {
    const gym = makeArea({ id: LifeAreaIdSchema.parse(uuid(301)), kind: "fitness" });
    const days = calendar({
      events: [
        timed("Gym", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z"),
        timed("Breakfast", "2026-11-04T13:00:00Z", "2026-11-04T14:00:00Z"),
        allDay("Reading day", "2026-11-04", "2026-11-05"),
      ],
      tasks: [
        task("Essay", { kind: "date", date: date("2026-11-04"), timeZone: chicago }),
        task("Quiz", { kind: "instant", at: instant("2026-11-04T14:30:00Z") }),
      ],
      areas: [gym],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    const titles = (list: CalendarDay["timed"] = []) => list.map((item) => item.title);
    expect(titles(days[0]?.allDay)).toEqual(["Reading day"]);
    expect(titles(days[0]?.timed)).toEqual(["Breakfast", "Gym"]);
    expect(titles(days[0]?.due)).toEqual(["Quiz", "Essay"]);
    expect(days[0]?.timed.find((item) => item.title === "Gym")).toMatchObject({
      kind: "event",
      timing: { kind: "timed", start: "2026-11-04T15:00:00Z", end: "2026-11-04T16:00:00Z" },
      origin: { provider: "google", calendarName: "Personal" },
    });
  });
});

describe("buildCalendar: item details", () => {
  it("a timed event from Fri 22:00 to Sat 01:00 is in both days' timed lists", () => {
    // Fri Nov 6 22:00 to Sat Nov 7 01:00 in New York (EST, UTC-5).
    const party = timed("Showcase afterparty", "2026-11-07T03:00:00Z", "2026-11-07T06:00:00Z");
    const days = calendar({ events: [party], from: "2026-11-06", to: "2026-11-08", zone: newYork });

    expect(days.map((day) => day.timed.map((item) => item.title))).toEqual([
      ["Showcase afterparty"],
      ["Showcase afterparty"],
    ]);
  });

  it("carries the calendar's color, or null when it has none", () => {
    const tinted = makeSource({ id: CalendarSourceIdSchema.parse(uuid(104)), color: "#9fe1e7" });
    const lecture = timed("Lecture", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      origin: originOf(tinted),
    });
    const lab = timed("Lab", "2026-11-04T17:00:00Z", "2026-11-04T18:00:00Z", {
      origin: originOf(personal),
    });
    const gone = timed("Gone", "2026-11-04T19:00:00Z", "2026-11-04T20:00:00Z", {
      origin: { ...originOf(tinted), calendarSourceId: null },
    });
    const own = timed("Own", "2026-11-04T21:00:00Z", "2026-11-04T22:00:00Z", { origin: null });
    const quiz = task(
      "Quiz",
      { kind: "date", date: date("2026-11-04"), timeZone: chicago },
      { calendarSourceId: tinted.id },
    );
    const [day] = calendar({
      events: [lecture, lab, gone, own],
      tasks: [quiz],
      sources: [personal, tinted],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });
    expect(day?.timed.map((i) => i.sourceColor)).toEqual(["#9fe1e7", null, null, null]);
    expect(day?.due[0]?.sourceColor).toBe("#9fe1e7");
  });

  it("carries location, notes, busy and origin; Orbit-made events have none", () => {
    const lecture = timed("Lecture", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      origin: originOf(shared),
      location: "Richards Hall 300",
      notes: "Bring a calculator",
      busy: false,
    });
    const lab = timed("Lab", "2026-11-04T17:00:00Z", "2026-11-04T18:00:00Z", {
      origin: { provider: "canvas", calendarName: "Feed", calendarSourceId: null },
    });
    const mine = timed("Mine", "2026-11-04T19:00:00Z", "2026-11-04T20:00:00Z", { origin: null });
    const [day] = calendar({
      events: [lecture, lab, mine],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(day?.timed).toMatchObject([
      {
        title: "Lecture",
        origin: { provider: "google", calendarName: "Shared" },
        location: "Richards Hall 300",
        notes: "Bring a calculator",
        busy: false,
      },
      { title: "Lab", origin: { provider: "canvas", calendarName: "Feed" }, location: null },
      { title: "Mine", origin: null },
    ]);
  });

  it("marks an open task due before now as overdue, and one due later as not", () => {
    const missed = task("Missed quiz", { kind: "instant", at: instant("2026-11-04T14:00:00Z") });
    const later = task("Later quiz", { kind: "instant", at: instant("2026-11-04T20:00:00Z") });
    const dateOnly = task("Essay", { kind: "date", date: date("2026-11-03"), timeZone: chicago });
    const days = calendar({
      tasks: [missed, later, dateOnly],
      from: "2026-11-03",
      to: "2026-11-05",
      zone: chicago,
      now: "2026-11-04T15:00:00Z",
    });

    const overdue = Object.fromEntries(
      days.flatMap((day) => day.due).map((item) => [item.title, item.overdue]),
    );
    expect(overdue).toEqual({ "Missed quiz": true, "Later quiz": false, Essay: true });
  });
});

describe("buildCalendar: series", () => {
  const rule = (
    extra: Partial<Extract<NonNullable<StoredEvent["rule"]>, { freq: "weekly" }>> = {},
  ): NonNullable<StoredEvent["rule"]> =>
    ({
      freq: "weekly",
      interval: 1,
      days: ["MO", "WE"],
      weekStart: "MO",
      end: { kind: "never" },
      ...extra,
    }) as NonNullable<StoredEvent["rule"]>;
  const lecture = (extra: Partial<Ev> = {}) =>
    timed("Lecture", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z", {
      rule: rule(),
      ...extra,
    });

  it("a weekly series shows on each matching day of the range with key event:<id>:<start>", () => {
    const series = lecture();
    const days = calendar({
      series: [series],
      from: "2026-11-02",
      to: "2026-11-10",
      zone: chicago,
    });

    expect(titlesByDay(days)["2026-11-03"]).toEqual([]);
    expect(days.flatMap((d) => d.timed.map((i) => i.key))).toEqual([
      `event:${series.id}:2026-11-02T15:00:00Z`,
      `event:${series.id}:2026-11-04T15:00:00Z`,
      `event:${series.id}:2026-11-09T15:00:00Z`,
    ]);
  });

  it("keeps wall time across fall-back in the series zone, whatever the viewer zone", () => {
    // Mondays 09:00 Chicago; DST ended 2026-11-01. A New York viewer sees 10:00 both before and after.
    const series = timed("Standup", "2026-10-26T14:00:00Z", "2026-10-26T14:30:00Z", {
      rule: rule({ days: ["MO"] }),
    });
    const days = calendar({
      series: [series],
      from: "2026-10-26",
      to: "2026-11-03",
      zone: newYork,
    });
    const [first, second] = days.flatMap((d) => d.timed);
    expect(startOf(first)).toBe("2026-10-26T14:00:00Z");
    expect(startOf(second)).toBe("2026-11-02T15:00:00Z");
    expect(wallClock(startOf(second), newYork)).toBe("10:00");
    expect(wallClock(startOf(second), chicago)).toBe("09:00");
  });

  it("a New York series keeps 09:00 New York across 2026-11-01", () => {
    const ny = { kind: "timed", timeZone: newYork } as const;
    const series = event(
      "Class",
      {
        ...ny,
        start: instant("2026-10-26T13:00:00Z"),
        end: instant("2026-10-26T14:00:00Z"),
      },
      { rule: rule({ days: ["MO"] }) },
    );
    const days = calendar({
      series: [series],
      from: "2026-10-26",
      to: "2026-11-03",
      zone: newYork,
    });
    const starts = days.flatMap((d) => d.timed).map((i) => startOf(i));
    expect(starts).toEqual(["2026-10-26T13:00:00Z", "2026-11-02T14:00:00Z"]);
  });

  it("an all-day series shows its occurrences as all-day items keyed by date", () => {
    const series = allDay("Trash day", "2026-11-02", "2026-11-03", {
      rule: rule({ days: ["MO"] }),
    });
    const days = calendar({
      series: [series],
      from: "2026-11-02",
      to: "2026-11-10",
      zone: newYork,
    });
    expect(days.flatMap((d) => d.allDay.map((i) => i.key))).toEqual([
      `event:${series.id}:2026-11-02`,
      `event:${series.id}:2026-11-09`,
    ]);
  });

  it("a cancelled exception removes its occurrence; a moved one shows at its new time, also when moved in from outside the range", () => {
    const series = lecture();
    const key = (originalStart: string) => ({ recurringEventId: series.id, originalStart });
    const cancelled = timed("Lecture", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z", {
      cancelled: true,
      recurringEventId: series.id,
      originalStart: instant("2026-11-02T15:00:00Z"),
    });
    const moved = timed("Lecture (moved)", "2026-11-06T18:00:00Z", "2026-11-06T19:00:00Z", {
      recurringEventId: series.id,
      originalStart: instant("2026-11-04T15:00:00Z"),
    });
    const movedIn = timed(
      "Lecture (from December)",
      "2026-11-05T18:00:00Z",
      "2026-11-05T19:00:00Z",
      {
        recurringEventId: series.id,
        originalStart: instant("2026-12-30T15:00:00Z"),
      },
    );
    const days = calendar({
      series: [series],
      events: [cancelled, moved, movedIn],
      exceptionKeys: [
        key("2026-11-02T15:00:00Z"),
        key("2026-11-04T15:00:00Z"),
        key("2026-12-30T15:00:00Z"),
      ],
      from: "2026-11-02",
      to: "2026-11-08",
      zone: chicago,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-11-02": [],
      "2026-11-03": [],
      "2026-11-04": [],
      "2026-11-05": ["Lecture (from December)"],
      "2026-11-06": ["Lecture (moved)"],
      "2026-11-07": [],
    });
    expect(days[4]?.timed[0]?.key).toBe(`event:${series.id}:2026-11-04T15:00:00Z`);
  });

  it("an exception key of a series suppresses the occurrence even if the exception moved away", () => {
    const series = lecture();
    const days = calendar({
      series: [series],
      exceptionKeys: [{ recurringEventId: series.id, originalStart: "2026-11-02T15:00:00Z" }],
      from: "2026-11-02",
      to: "2026-11-04",
      zone: chicago,
    });
    expect(titlesByDay(days)).toEqual({ "2026-11-02": [], "2026-11-03": [] });
  });

  it("a multi-day all-day occurrence starting before the range shows on the in-range days only", () => {
    // Fridays, 3 days long (Fri to Mon exclusive): the Nov 6 one is still on Nov 8 and 9.
    const series = allDay("Retreat", "2026-11-06", "2026-11-09", { rule: rule({ days: ["FR"] }) });
    const days = calendar({
      series: [series],
      from: "2026-11-08",
      to: "2026-11-10",
      zone: newYork,
    });
    expect(titlesByDay(days)).toEqual({ "2026-11-08": ["Retreat"], "2026-11-09": [] });
    expect(days[0]?.allDay[0]?.key).toBe(`event:${series.id}:2026-11-06`);
  });

  it("an occurrence takes the series' origin and calendar color", () => {
    const tinted = makeSource({ id: CalendarSourceIdSchema.parse(uuid(104)), color: "#9fe1e7" });
    const series = lecture({ origin: originOf(tinted) });
    const [day] = calendar({
      series: [series],
      sources: [tinted],
      from: "2026-11-02",
      to: "2026-11-03",
      zone: chicago,
    });
    expect(day?.timed[0]).toMatchObject({
      origin: { provider: "google", calendarName: tinted.name },
      sourceColor: "#9fe1e7",
    });
  });
});

describe("buildCalendar: edit targets", () => {
  const weekly = (extra: Partial<Ev> = {}) =>
    timed("Lecture", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z", {
      rule: {
        freq: "weekly",
        interval: 1,
        days: ["MO"],
        weekStart: "MO",
        end: { kind: "never" },
      } as NonNullable<StoredEvent["rule"]>,
      ...extra,
    });
  const range = { from: "2026-11-02", to: "2026-11-03", zone: chicago };

  it("a one-off targets itself and copies its meeting link", () => {
    const one = timed("Coffee", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z", {
      meetingLink: "https://meet.example/abc",
    });
    const [item] = calendar({ events: [one], ...range })[0]?.timed ?? [];
    expect(item).toMatchObject({
      ref: { kind: "event", id: one.id },
      repeat: null,
      meetingLink: "https://meet.example/abc",
    });
  });

  it("an occurrence targets its series and original start, with the rule text", () => {
    const series = weekly();
    const [item] = calendar({ series: [series], ...range })[0]?.timed ?? [];
    expect(item).toMatchObject({
      ref: { kind: "occurrence", seriesId: series.id, originalStart: "2026-11-02T15:00:00Z" },
      repeat: "Weekly on Monday",
    });
  });

  it("an exception targets itself; repeat comes from its series, or a fallback", () => {
    const series = weekly();
    const original = instant("2026-11-02T15:00:00Z");
    const exception = timed("Moved", "2026-11-02T18:00:00Z", "2026-11-02T19:00:00Z", {
      recurringEventId: series.id,
      originalStart: original,
    });
    const keys = [{ recurringEventId: series.id, originalStart: original }];
    const withSeries = calendar({
      events: [exception],
      series: [series],
      exceptionKeys: keys,
      ...range,
    });
    expect(withSeries[0]?.timed[0]).toMatchObject({
      ref: { kind: "event", id: exception.id },
      repeat: "Weekly on Monday",
    });
    const orphan = calendar({ events: [exception], exceptionKeys: keys, ...range });
    expect(orphan[0]?.timed[0]?.repeat).toBe("Repeating event");
  });

  it("firstOfSeries is true only on the series' first occurrence and its exception", () => {
    const series = weekly();
    const week = { from: "2026-11-02", to: "2026-11-10", zone: chicago };
    const timedOf = (days: CalendarDay[]) =>
      days.flatMap((d) => d.timed.map((i) => [i.title, i.firstOfSeries]));
    const one = timed("Coffee", "2026-11-03T15:00:00Z", "2026-11-03T16:00:00Z");
    expect(timedOf(calendar({ series: [series], events: [one], ...week }))).toEqual([
      ["Lecture", true],
      ["Coffee", false],
      ["Lecture", false],
    ]);

    const original = instant("2026-11-02T15:00:00Z");
    const moved = (start: string, end: string, originalStart = original) =>
      timed("Moved", start, end, { recurringEventId: series.id, originalStart });
    const first = moved("2026-11-02T18:00:00Z", "2026-11-02T19:00:00Z");
    const later = moved(
      "2026-11-09T18:00:00Z",
      "2026-11-09T19:00:00Z",
      instant("2026-11-09T15:00:00Z"),
    );
    const days = calendar({
      events: [first, later],
      series: [series],
      exceptionKeys: [first, later].map((e) => ({
        recurringEventId: series.id,
        originalStart: e.originalStart!,
      })),
      ...week,
    });
    expect(timedOf(days)).toEqual([
      ["Moved", true],
      ["Moved", false],
    ]);
    const due = task("Essay", { kind: "instant", at: instant("2026-11-02T15:00:00Z") });
    expect(calendar({ tasks: [due], ...range })[0]?.due[0]?.firstOfSeries).toBe(false);
  });

  it("occurrences and exceptions carry the series' rule", () => {
    const series = weekly();
    const original = instant("2026-11-02T15:00:00Z");
    const exception = timed("Moved", "2026-11-02T18:00:00Z", "2026-11-02T19:00:00Z", {
      recurringEventId: series.id,
      originalStart: original,
    });
    const one = timed("Coffee", "2026-11-02T20:00:00Z", "2026-11-02T21:00:00Z");
    const week = { from: "2026-11-02", to: "2026-11-10", zone: chicago };
    const days = calendar({
      events: [exception, one],
      series: [series],
      exceptionKeys: [{ recurringEventId: series.id, originalStart: original }],
      ...week,
    });
    expect(days.flatMap((d) => d.timed.map((i) => [i.title, i.rule]))).toEqual([
      ["Moved", series.rule],
      ["Coffee", null],
      ["Lecture", series.rule],
    ]);
  });

  it("a London series seen from New York gets its until as the London date", () => {
    // Wednesdays 02:00 London (Tuesday 21:00 New York), until the end of Wed Nov 11 in London.
    const series = event(
      "Call",
      {
        kind: "timed",
        start: instant("2026-11-04T02:00:00Z"),
        end: instant("2026-11-04T03:00:00Z"),
        timeZone: zone("Europe/London"),
      },
      {
        rule: {
          freq: "weekly",
          interval: 1,
          days: ["WE"],
          weekStart: "MO",
          end: { kind: "until", until: instant("2026-11-11T23:59:59Z") },
        },
      },
    );
    const days = calendar({
      series: [series],
      from: "2026-11-01",
      to: "2026-11-15",
      zone: newYork,
    });
    expect(days.flatMap((d) => d.timed.map((i) => i.rule?.end))).toEqual([
      { kind: "until", until: "2026-11-11" },
      { kind: "until", until: "2026-11-11" },
    ]);
  });

  it("rule is null when the series isn't loaded", () => {
    const series = weekly();
    const exception = timed("Moved", "2026-11-02T18:00:00Z", "2026-11-02T19:00:00Z", {
      recurringEventId: series.id,
      originalStart: instant("2026-11-02T15:00:00Z"),
    });
    const [item] = calendar({ events: [exception], ...range })[0]?.timed ?? [];
    expect(item).toMatchObject({ repeat: "Repeating event", rule: null });
    const due = task("Essay", { kind: "instant", at: instant("2026-11-02T15:00:00Z") });
    expect(calendar({ tasks: [due], ...range })[0]?.due[0]?.rule).toBeNull();
  });

  it("a due item has no ref, repeat or link", () => {
    const due = task("Essay", { kind: "instant", at: instant("2026-11-02T15:00:00Z") });
    const [item] = calendar({ tasks: [due], ...range })[0]?.due ?? [];
    expect(item).toMatchObject({ ref: null, repeat: null, meetingLink: null });
  });

  describe("tasks", () => {
    const block = timed("Write essay", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z");
    const orbitTask = (extra: Partial<Task> = {}) =>
      makeTask({ id: TaskIdSchema.parse(uuid(900)), ...extra });
    const linkedBlock = () => ({ ...block, taskId: TaskIdSchema.parse(uuid(900)) });

    it("an event linked to an open task carries it, with the event's start", () => {
      const [item] = calendar({ events: [linkedBlock()], tasks: [orbitTask()], ...range })[0]!
        .timed;
      expect(item!.task).toEqual({
        id: uuid(900),
        done: false,
        blockStart: "2026-11-02T15:00:00Z",
        missed: false,
      });
    });

    it("a done task shows done", () => {
      const tasks = [orbitTask({ status: "done" })];
      const [item] = calendar({ events: [linkedBlock()], tasks, ...range })[0]!.timed;
      expect(item!.task).toMatchObject({ done: true });
    });

    it("a plain event has no task", () => {
      expect(
        calendar({ events: [block], tasks: [orbitTask()], ...range })[0]!.timed[0]!.task,
      ).toBeNull();
    });

    it("a due Canvas task whose block ended is missed", () => {
      const due = task(
        "Essay",
        { kind: "instant", at: instant("2026-11-02T15:00:00Z") },
        {
          block: {
            eventId: EventIdSchema.parse(uuid(901)),
            start: instant("2026-11-02T12:00:00Z"),
            end: instant("2026-11-02T13:00:00Z"),
          },
        },
      );
      const [item] = calendar({ tasks: [due], now: "2026-11-02T14:00:00Z", ...range })[0]!.due;
      expect(item!.task).toEqual({
        id: due.id,
        done: false,
        blockStart: "2026-11-02T12:00:00Z",
        missed: true,
      });
    });

    it("an Orbit task with a due date is not a due item", () => {
      const tasks = [orbitTask({ due: { kind: "instant", at: instant("2026-11-02T15:00:00Z") } })];
      expect(calendar({ tasks, ...range })[0]!.due).toEqual([]);
    });
  });
});
