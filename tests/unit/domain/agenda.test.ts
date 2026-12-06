import { describe, expect, it } from "vitest";
import { buildAgenda, todayRange, weekRange, type AgendaDay } from "@/modules/events/domain";
import type { StoredEvent, StoredTask } from "@/modules/integrations/domain";
import {
  CalendarSourceIdSchema,
  EventIdSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TaskIdSchema,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { instant, makeArea, makeSource, zone } from "../fixtures";

const chicago = zone("America/Chicago");
const newYork = zone("America/New_York");
const date = (value: string) => LocalDateSchema.parse(value);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const personal = makeSource({ id: CalendarSourceIdSchema.parse(uuid(101)) });
const shared = makeSource({ id: CalendarSourceIdSchema.parse(uuid(102)), name: "Shared" });

let next = 0;
function timed(title: string, start: string, end: string, extra: Partial<StoredEvent> = {}) {
  return event(
    title,
    { kind: "timed", start: instant(start), end: instant(end), timeZone: chicago },
    extra,
  );
}
function allDay(
  title: string,
  startDate: string,
  endDate: string,
  extra: Partial<StoredEvent> = {},
) {
  return event(
    title,
    { kind: "all_day", startDate: date(startDate), endDate: date(endDate) },
    extra,
  );
}
function event(
  title: string,
  timing: StoredEvent["timing"],
  extra: Partial<StoredEvent>,
): StoredEvent {
  next += 1;
  return {
    id: EventIdSchema.parse(uuid(next)),
    calendarSourceId: personal.id,
    source: "google",
    externalId: `ext-${next}`,
    icalUid: null,
    etag: null,
    timing,
    title,
    notes: null,
    location: null,
    busy: true,
    cancelled: false,
    ...extra,
  };
}
function task(title: string, due: StoredTask["due"], extra: Partial<StoredTask> = {}): StoredTask {
  next += 1;
  return {
    id: TaskIdSchema.parse(uuid(next)),
    calendarSourceId: personal.id,
    externalId: `event-assignment-${next}`,
    title,
    due,
    status: "todo",
    ...extra,
  };
}

function agenda(input: {
  events?: StoredEvent[];
  tasks?: StoredTask[];
  from: string;
  to: string;
  zone: TimeZoneId;
  sources?: (typeof personal)[];
  areas?: ReturnType<typeof makeArea>[];
}): AgendaDay[] {
  return buildAgenda({
    events: input.events ?? [],
    tasks: input.tasks ?? [],
    sources: input.sources ?? [personal, shared],
    areas: input.areas ?? [],
    from: date(input.from),
    to: date(input.to),
    zone: input.zone,
  });
}
const titlesByDay = (days: AgendaDay[]) =>
  Object.fromEntries(days.map((day) => [day.date, day.items.map((item) => item.title)]));
const wallClock = (at: string | null, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(Date.parse(at ?? ""));

describe("buildAgenda: zones and DST", () => {
  it("a 9:00 Chicago event in the week DST ends shows at 10:00 for a New York viewer", () => {
    // DST ended in the US on 2026-11-01: 9:00 Chicago is 14:00Z before it and 15:00Z after.
    const before = timed("Standup", "2026-10-30T14:00:00Z", "2026-10-30T14:30:00Z");
    const after = timed("Standup", "2026-11-02T15:00:00Z", "2026-11-02T15:30:00Z");
    const days = agenda({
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
      const [item] = day?.items ?? [];
      expect(wallClock(item?.start ?? null, newYork)).toBe("10:00");
      expect(wallClock(item?.start ?? null, chicago)).toBe("09:00");
    }
  });

  it("a multi-day all-day event appears on each day it spans, honouring the exclusive end", () => {
    const trip = allDay("Fall break trip", "2026-11-05", "2026-11-08");
    const days = agenda({ events: [trip], from: "2026-11-04", to: "2026-11-09", zone: newYork });

    expect(titlesByDay(days)).toEqual({
      "2026-11-04": [],
      "2026-11-05": ["Fall break trip"],
      "2026-11-06": ["Fall break trip"],
      "2026-11-07": ["Fall break trip"],
      "2026-11-08": [],
    });
    expect(days[1]?.items[0]).toMatchObject({
      kind: "event",
      allDay: true,
      start: null,
      end: null,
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
    const days = agenda({
      tasks: [pset, reading],
      from: "2026-11-06",
      to: "2026-11-08",
      zone: chicago,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-11-06": ["Problem Set 7 [MATH-221-01]", "Reading response"],
      "2026-11-07": [],
    });
    expect(days[0]?.items).toMatchObject([
      { kind: "due", allDay: false, start: "2026-11-07T05:59:00Z", end: null, source: "canvas" },
      { kind: "due", allDay: false, start: null, end: null, source: "canvas" },
    ]);
  });

  it("a timed event spanning midnight appears on each local day it touches", () => {
    const party = timed("Late show", "2026-11-03T04:00:00Z", "2026-11-03T06:00:00Z");
    const endsAtMidnight = timed("Evening class", "2026-11-03T04:00:00Z", "2026-11-03T05:00:00Z");
    const days = agenda({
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
    const days = agenda({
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
    const days = agenda({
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

describe("buildAgenda", () => {
  it("the same iCalUID on two calendars shows once", () => {
    const area = makeArea({ id: LifeAreaIdSchema.parse(uuid(201)), kind: "clubs" });
    const first = { ...shared, defaultLifeAreaId: area.id };
    const onShared = timed("Team sync", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      calendarSourceId: shared.id,
      icalUid: "invite-1@example.com",
    });
    const onPersonal = {
      ...onShared,
      id: EventIdSchema.parse(uuid(900)),
      calendarSourceId: personal.id,
    };
    const days = agenda({
      events: [onPersonal, onShared],
      sources: [first, personal],
      areas: [area],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(days[0]?.items).toHaveLength(1);
    expect(days[0]?.items[0]).toMatchObject({ key: `event:${onShared.id}`, lifeAreaId: area.id });
  });

  it("dedupes the same start instant written with and without milliseconds", () => {
    const fromGoogle = timed("Team sync", "2026-11-04T15:00:00.000Z", "2026-11-04T16:00:00.000Z", {
      icalUid: "invite-2@example.com",
    });
    const fromOther = timed("Team sync", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      calendarSourceId: shared.id,
      icalUid: "invite-2@example.com",
    });
    const days = agenda({
      events: [fromGoogle, fromOther],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(days[0]?.items.map((item) => item.key)).toEqual([`event:${fromGoogle.id}`]);
  });

  it("keeps each occurrence of a recurring series that shares one iCalUID", () => {
    const mon = timed("Lecture", "2026-11-02T15:00:00Z", "2026-11-02T16:00:00Z", {
      icalUid: "series@google.com",
    });
    const wed = timed("Lecture", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      icalUid: "series@google.com",
    });
    const days = agenda({
      events: [mon, wed],
      from: "2026-11-02",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(titlesByDay(days)).toEqual({
      "2026-11-02": ["Lecture"],
      "2026-11-03": [],
      "2026-11-04": ["Lecture"],
    });
  });

  it("hides items from calendars that are not included", () => {
    const hidden = timed("Hidden", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", {
      calendarSourceId: shared.id,
    });
    const days = agenda({
      events: [hidden],
      sources: [personal, { ...shared, included: false }],
      from: "2026-11-04",
      to: "2026-11-05",
      zone: chicago,
    });

    expect(days[0]?.items).toEqual([]);
  });

  it("cancelled and done items are hidden", () => {
    const due = { kind: "date", date: date("2026-11-04"), timeZone: chicago } as const;
    const days = agenda({
      events: [
        timed("Cancelled", "2026-11-04T15:00:00Z", "2026-11-04T16:00:00Z", { cancelled: true }),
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
    expect(agenda({ from: "2026-12-30", to: "2027-01-02", zone: chicago })).toEqual([
      { date: "2026-12-30", items: [] },
      { date: "2026-12-31", items: [] },
      { date: "2027-01-01", items: [] },
    ]);
    expect(agenda({ from: "2026-12-30", to: "2026-12-30", zone: chicago })).toEqual([]);
  });

  it("all-day before timed before date-only due", () => {
    const gym = makeArea({ id: LifeAreaIdSchema.parse(uuid(301)), kind: "fitness" });
    const days = agenda({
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

    expect(titlesByDay(days)).toEqual({
      "2026-11-04": ["Reading day", "Breakfast", "Quiz", "Gym", "Essay"],
    });
    expect(days[0]?.items.find((item) => item.title === "Gym")).toMatchObject({
      kind: "event",
      allDay: false,
      start: "2026-11-04T15:00:00Z",
      end: "2026-11-04T16:00:00Z",
      lifeAreaId: gym.id,
      source: "google",
    });
  });
});

describe("todayRange and weekRange", () => {
  const tokyo = zone("Asia/Tokyo");
  const at = (iso: string) => Date.parse(iso);

  it("today is the profile zone's date, not the server's", () => {
    // 03:00 UTC on Dec 5 is still Dec 4 in New York and already midday Dec 5 in Tokyo.
    expect(todayRange(at("2026-12-05T03:00:00Z"), newYork)).toEqual({
      from: date("2026-12-04"),
      to: date("2026-12-05"),
    });
    expect(todayRange(at("2026-12-05T03:00:00Z"), tokyo)).toEqual({
      from: date("2026-12-05"),
      to: date("2026-12-06"),
    });
  });

  it("today crosses the end of the month and year", () => {
    expect(todayRange(at("2026-12-31T20:00:00Z"), newYork)).toEqual({
      from: date("2026-12-31"),
      to: date("2027-01-01"),
    });
  });

  it("today is one local day across spring-forward and fall-back", () => {
    expect(todayRange(at("2026-03-08T12:00:00Z"), newYork)).toEqual({
      from: date("2026-03-08"),
      to: date("2026-03-09"),
    });
    expect(todayRange(at("2026-11-01T06:30:00Z"), newYork)).toEqual({
      from: date("2026-11-01"),
      to: date("2026-11-02"),
    });
  });

  it("the week starts on Monday or Sunday per the preference", () => {
    // Saturday Dec 5, 2026.
    const now = at("2026-12-05T15:00:00Z");
    expect(weekRange(now, newYork, "monday")).toEqual({
      from: date("2026-11-30"),
      to: date("2026-12-07"),
    });
    expect(weekRange(now, newYork, "sunday")).toEqual({
      from: date("2026-11-29"),
      to: date("2026-12-06"),
    });
  });

  it("a Sunday is the last day of a Monday week and the first of a Sunday week", () => {
    const sunday = at("2026-12-06T15:00:00Z");
    expect(weekRange(sunday, newYork, "monday").from).toBe("2026-11-30");
    expect(weekRange(sunday, newYork, "sunday").from).toBe("2026-12-06");
  });

  it("a week spans the year end and the zone's date decides the week", () => {
    // Monday Jan 4 2027, 02:00 UTC: still Sunday Jan 3 in New York.
    expect(weekRange(at("2027-01-04T02:00:00Z"), newYork, "monday")).toEqual({
      from: date("2026-12-28"),
      to: date("2027-01-04"),
    });
  });
});
