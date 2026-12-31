import { describe, expect, it } from "vitest";
import { buildSnapshot, type AssistantContext } from "@/modules/assistant/domain";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, type CalendarDay } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { EventRef } from "@/modules/events/domain";
import type { Person } from "@/modules/life-areas/domain";
import type { Instant, LocalDate, PersonId, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const at = (date: string, time: string, zone: TimeZoneId): Instant => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return wallTimeToInstant(d(date), h * 60 + m, zone);
};

let n = 0;
const event = (
  zone: TimeZoneId,
  date: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> = {},
): CalendarItem => ({
  key: `k${String(++n).padStart(4, "0")}`,
  kind: "event",
  title: `Event ${n}`,
  timing: { kind: "timed", start: at(date, from, zone), end: at(date, to, zone) },
  lifeAreaId: null,
  alsoLifeAreaIds: [],
  areaGuess: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { id: `ev-${n}` } as unknown as EventRef,
  repeat: null,
  rule: null,
  firstOfSeries: false,
  overdue: false,
  task: null,
  ...over,
});

const dayOf = (date: string, timed: CalendarItem[] = []): CalendarDay => ({
  date: d(date),
  allDay: [],
  timed,
  due: [],
});
/** One CalendarDay per local date from `from` to `to`, with the items placed on their start date. */
const days = (from: string, to: string, items: Array<[string, CalendarItem]> = []) => {
  const out: CalendarDay[] = [];
  for (let date = d(from); date <= d(to); date = addDays(date, 1))
    out.push(
      dayOf(
        date,
        items.filter(([x]) => x === date).map(([, i]) => i),
      ),
    );
  return out;
};

const context = (over: Partial<AssistantContext> = {}): AssistantContext => ({
  now: at("2027-01-13", "10:00", NY),
  zone: NY,
  timeFormat: "12h",
  weekStartsOn: "monday",
  days: [],
  busy: [],
  pastBusy: [],
  basics: { routine: DEFAULT_ROUTINE, places: [], walks: [], overrides: [], sleepOverrides: [] },
  tasks: [],
  slipping: [],
  people: [],
  habits: [],
  areas: [],
  me: { lead: "", bars: [], goals: [] },
  windowDays: [],
  habitDoneThisWeek: {},
  activityAreaId: null,
  ...over,
});

describe("buildSnapshot", () => {
  it("the window runs from the week's start to 14 days ahead", () => {
    // Wednesday 2027-01-13, week starts Monday.
    const before = event(NY, "2027-01-10", "09:00", "10:00");
    const first = event(NY, "2027-01-11", "09:00", "10:00");
    const last = event(NY, "2027-01-27", "09:00", "10:00");
    const after = event(NY, "2027-01-28", "09:00", "10:00");
    const all = days("2027-01-10", "2027-01-28", [
      ["2027-01-10", before],
      ["2027-01-11", first],
      ["2027-01-27", last],
      ["2027-01-28", after],
    ]);
    // The caller filters to the window; the snapshot states it and reads only `windowDays`.
    const windowDays = all.filter((x) => x.date >= "2027-01-11" && x.date <= "2027-01-27");
    const { snapshot } = buildSnapshot(context({ windowDays }));
    expect(snapshot.window).toEqual({ from: "2027-01-11", to: "2027-01-27" });
    expect(snapshot.events.map((e) => e.title)).toEqual([first.title, last.title]);
  });

  it("events get e-ids by start and map back to their item", () => {
    const later = event(NY, "2027-01-14", "09:00", "10:00");
    const earlier = event(NY, "2027-01-13", "15:00", "16:00");
    const { snapshot, refs } = buildSnapshot(
      context({
        windowDays: days("2027-01-11", "2027-01-27", [
          ["2027-01-14", later],
          ["2027-01-13", earlier],
        ]),
      }),
    );
    expect(snapshot.events.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(refs.get("e1")).toEqual({ kind: "event", item: earlier });
  });

  it("wall times are in the profile zone, not the server's", () => {
    const e = event(TOKYO, "2027-01-13", "09:00", "10:00");
    const { snapshot } = buildSnapshot(
      context({ zone: TOKYO, windowDays: days("2027-01-11", "2027-01-27", [["2027-01-13", e]]) }),
    );
    expect(snapshot.events[0]).toMatchObject({
      start: "2027-01-13 09:00",
      end: "2027-01-13 10:00",
    });
  });

  it("a DST week keeps wall times", () => {
    // US spring forward is 2027-03-14.
    const e = event(NY, "2027-03-14", "10:00", "11:00");
    const { snapshot } = buildSnapshot(
      context({
        now: at("2027-03-10", "10:00", NY),
        windowDays: days("2027-03-08", "2027-03-24", [["2027-03-14", e]]),
      }),
    );
    expect(snapshot.events[0]!.start).toBe("2027-03-14 10:00");
  });

  it("notes, locations, attendees and people never appear", () => {
    const e = event(NY, "2027-01-13", "15:00", "16:00", {
      location: "12 Elm Street",
      notes: "bring the secret folder",
      meetingLink: "https://meet.example/abc",
    });
    const zed = {
      id: "p1" as PersonId,
      name: "Zed",
      lifeAreaId: null,
      everyDays: 14,
      lastSeenOn: null,
    } as unknown as Person;
    const { snapshot } = buildSnapshot(
      context({ people: [zed], windowDays: days("2027-01-11", "2027-01-27", [["2027-01-13", e]]) }),
    );
    const json = JSON.stringify(snapshot);
    for (const secret of ["Elm Street", "secret folder", "meet.example", "Zed", "ev-"])
      expect(json).not.toContain(secret);
  });

  it("a habit's done count comes from the context, check-offs included", () => {
    const habit = {
      id: "h1",
      title: "Stretch",
      cadence: { kind: "per_week", times: 3 },
      active: true,
    };
    const { snapshot } = buildSnapshot(
      context({
        habitDoneThisWeek: { h1: 2 },
        me: {
          lead: "",
          bars: [],
          goals: [{ habit, squares: [null] }],
        } as unknown as AssistantContext["me"],
      }),
    );
    expect(snapshot.habits).toEqual([{ name: "Stretch", perWeek: 3, doneThisWeek: 2 }]);
  });

  it("imported events say where they came from", () => {
    const e = event(NY, "2027-01-13", "15:00", "16:00", {
      origin: { provider: "google", calendarName: "Work" },
    });
    const { snapshot } = buildSnapshot(
      context({ windowDays: days("2027-01-11", "2027-01-27", [["2027-01-13", e]]) }),
    );
    expect(snapshot.events[0]!.from).toBe("google");
  });

  it("over the cap, past events go first and leftOut counts them", () => {
    const items: Array<[string, CalendarItem]> = [];
    // Two past events on Monday and Tuesday, 299 future ones on Thursday onwards.
    items.push(["2027-01-11", event(NY, "2027-01-11", "09:00", "09:30", { title: "oldest" })]);
    items.push(["2027-01-12", event(NY, "2027-01-12", "09:00", "09:30", { title: "newer" })]);
    for (let i = 0; i < 299; i++) {
      const date = addDays(d("2027-01-14"), i % 10);
      items.push([date, event(NY, date, "09:00", "09:30")]);
    }
    const { snapshot } = buildSnapshot(
      context({ windowDays: days("2027-01-11", "2027-01-27", items) }),
    );
    expect(snapshot.events).toHaveLength(300);
    expect(snapshot.events.map((e) => e.title)).not.toContain("oldest");
    expect(snapshot.events.map((e) => e.title)).toContain("newer");
    expect(snapshot.leftOut.events).toBe(1);
  });

  it("free stretches skip sleep, meals and events", () => {
    const meeting = event(NY, "2027-01-14", "14:00", "15:00");
    const { snapshot } = buildSnapshot(
      context({
        windowDays: days("2027-01-11", "2027-01-27", [["2027-01-14", meeting]]),
        busy: [
          { start: at("2027-01-14", "14:00", NY), end: at("2027-01-14", "15:00", NY) },
          { start: at("2027-01-14", "12:00", NY), end: at("2027-01-14", "12:30", NY) },
        ],
      }),
    );
    const clash = (from: string, to: string) =>
      snapshot.free.some((f) => f.start < `2027-01-14 ${to}` && f.end > `2027-01-14 ${from}`);
    expect(snapshot.free.length).toBeGreaterThan(0);
    expect(clash("14:00", "15:00")).toBe(false);
    expect(clash("12:00", "12:30")).toBe(false);
    // Off hours (before 08:00 wake, after 22:00) are never free.
    expect(snapshot.free.every((f) => !f.start.endsWith("03:00"))).toBe(true);
    expect(clash("00:00", "08:00")).toBe(false);
  });
});
