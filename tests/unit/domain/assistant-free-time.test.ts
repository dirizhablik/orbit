import { describe, expect, it } from "vitest";
import {
  freeTime,
  weekRecap,
  type AssistantAction,
  type AssistantContext,
  type AssistantRequest,
} from "@/modules/assistant/domain";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { wallTimeToInstant } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import type { SlippingRow } from "@/modules/insights/domain";
import type { Person } from "@/modules/life-areas/domain";
import type {
  HabitId,
  Instant,
  InstantRange,
  LifeAreaId,
  LocalDate,
  PersonId,
  TaskId,
  TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

const NY = "America/New_York" as TimeZoneId;
const GYM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const FRIENDS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LifeAreaId;
const LONG_AGO = "2026-01-01T00:00:00Z" as Instant;
const d = (s: string) => s as LocalDate;
/** A wall time "HH:MM" on a local date, in `zone`. */
const at = (date: string, time: string, zone = NY): Instant => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return wallTimeToInstant(d(date), h * 60 + m, zone);
};
const range = (date: string, from: string, to: string, zone = NY): InstantRange => ({
  start: at(date, from, zone),
  end: at(date, to, zone),
});

// Wednesday 2026-12-09, 2pm in New York.
const NOW = at("2026-12-09", "14:00");

let n = 0;
const task = (title: string, over: Partial<Task> = {}): Task => ({
  id: `dddddddd-dddd-4ddd-8ddd-${String(++n).padStart(12, "0")}` as TaskId,
  title,
  lifeAreaId: null,
  estimateMinutes: 60,
  due: null,
  status: "todo",
  completedAt: null,
  source: "orbit",
  calendarSourceId: null,
  externalId: null,
  block: null,
  createdAt: LONG_AGO,
  ...over,
});
const dueFriday = { kind: "date", date: d("2026-12-11"), timeZone: NY } as const;

const slip = (label: string, days: number, over: Partial<SlippingRow> = {}): SlippingRow => ({
  id: `slip:habit:${label}`,
  title: label,
  label,
  areaId: GYM,
  days,
  minutes: 60,
  checkoffOnly: false,
  checkoff: false,
  slot: null,
  ...over,
});
const person = (name: string): Person => ({
  id: `eeeeeeee-eeee-4eee-8eee-${String(++n).padStart(12, "0")}` as PersonId,
  lifeAreaId: FRIENDS,
  name: name as Person["name"],
  everyDays: 14,
  lastSeenOn: null,
  createdAt: LONG_AGO,
});

const context = (over: Partial<AssistantContext> = {}): AssistantContext => ({
  now: NOW,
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
  me: { lead: "Nothing on your calendar this week yet.", bars: [], goals: [] },
  windowDays: [],
  habitDoneThisWeek: {},
  activityAreaId: null,
  ...over,
});

const request = (over: Partial<AssistantRequest> = {}): AssistantRequest => ({
  intent: "free_time",
  when: null,
  mood: null,
  activity: null,
  timesPerWeek: null,
  minutes: null,
  eventRef: null,
  ...over,
});

const titleOf = (a: AssistantAction) =>
  a.kind === "add_event" || a.kind === "schedule_task"
    ? a.kind === "add_event"
      ? a.event.title
      : a.title
    : null;
const titles = (actions: AssistantAction[]) => actions.map(titleOf);
const lengthOf = (a: AssistantAction) => {
  const r = a.kind === "add_event" ? a.event : a.kind === "schedule_task" ? a : null;
  return r ? (Date.parse(r.end) - Date.parse(r.start)) / 60_000 : null;
};

// A free 2pm–4pm today, and a pool of ideas from the user's data.
const twoHoursToday = [range("2026-12-09", "16:00", "22:00")];
const pool = {
  slipping: [slip("Gym", 9)],
  tasks: [
    task("Problem set 6", { due: dueFriday }),
    task("Buy groceries", { estimateMinutes: 30 }),
  ],
};

describe("freeTime", () => {
  it("picks the next free slot by default and says when it is", () => {
    const answer = freeTime(request(), context({ busy: twoHoursToday, ...pool }));
    expect(answer.picker?.slot).toEqual({
      start: at("2026-12-09", "14:00"),
      end: at("2026-12-09", "16:00"),
    });
    expect(answer.picker?.mood).toBe("any");
    expect(answer.lines[0]).toBe("Today, 2pm to 4pm is free.");
  });

  it("offers the slot asked about, from the asked time", () => {
    const answer = freeTime(
      request({ when: { day: d("2026-12-10"), minute: 18 * 60 } }),
      context({ busy: twoHoursToday, ...pool }),
    );
    expect(answer.picker?.slot).toEqual({
      start: at("2026-12-10", "18:00"),
      end: at("2026-12-10", "22:00"),
    });
    expect(answer.lines[0]).toBe("Tomorrow, 6pm to 10pm is free.");
    expect(answer.picker?.slots).toContainEqual({
      start: at("2026-12-10", "08:00"),
      end: at("2026-12-10", "22:00"),
    });
  });

  it("offers exactly 3 ideas that fit, each with a why from data", () => {
    const answer = freeTime(request(), context({ busy: twoHoursToday, ...pool }));
    expect(answer.actions).toHaveLength(3);
    expect(answer.actions.map((a) => [a.label, titleOf(a), a.detail])).toEqual([
      ["Add", "Problem set 6", "Due Fri"],
      ["Add", "Gym", "9 days since"],
      ["Add", "Buy groceries", "In your Inbox"],
    ]);
    for (const a of answer.actions) {
      expect(lengthOf(a)).toBeLessThanOrEqual(120);
      expect(a.kind === "add_event" ? a.event.start : a.kind === "schedule_task" && a.start).toBe(
        NOW,
      );
    }
  });

  it("schedules a task as itself, and adds a Slipping habit as an event in its area", () => {
    const [problemSet, gym] = freeTime(
      request(),
      context({ busy: twoHoursToday, ...pool }),
    ).actions;
    expect(problemSet).toMatchObject({ kind: "schedule_task", taskId: pool.tasks[0]!.id });
    expect(gym).toMatchObject({
      kind: "add_event",
      event: { title: "Gym", lifeAreaId: GYM, start: NOW, end: at("2026-12-09", "15:00") },
    });
  });

  it("low energy favours short, restful items over work", () => {
    const answer = freeTime(request({ mood: "low" }), context({ busy: twoHoursToday, ...pool }));
    expect(answer.picker?.mood).toBe("low");
    expect(titles(answer.actions).slice(0, 2).sort()).toEqual(["Rest, phone away", "Walk outside"]);
    expect(titles(answer.actions)).not.toContain("Problem set 6");
    expect(titles(answer.actions)).not.toContain("Buy groceries");
    expect(answer.lines[0]).toBe(
      "Today, 2pm to 4pm is free. Low energy is fine. None of these ask much of you.",
    );
  });

  it("focused favours tasks", () => {
    const answer = freeTime(request({ mood: "focus" }), context({ busy: twoHoursToday, ...pool }));
    expect(titles(answer.actions)).toEqual(["Problem set 6", "Buy groceries", "Gym"]);
  });

  it("social favours Slipping people and items that name your people", () => {
    const answer = freeTime(
      request({ mood: "social" }),
      context({
        busy: twoHoursToday,
        slipping: [
          ...pool.slipping,
          slip("Sam", 12, { id: "slip:person:p1", title: "See Sam", areaId: FRIENDS }),
        ],
        tasks: [...pool.tasks, task("Text Priya about dinner", { estimateMinutes: 15 })],
        people: [person("Priya")],
      }),
    );
    expect(titles(answer.actions).slice(0, 2)).toEqual(["See Sam", "Text Priya about dinner"]);
    expect(answer.actions[0]?.detail).toBe("12 days since");
  });

  it("lists what is too long for the slot as a misfit", () => {
    const answer = freeTime(
      request(),
      context({
        busy: [range("2026-12-09", "14:45", "22:00")],
        tasks: [task("Essay draft", { estimateMinutes: 90, due: dueFriday })],
      }),
    );
    expect(answer.misfits).toEqual([{ title: "Essay draft", why: "Needs 1h 30m, you have 45m" }]);
    expect(titles(answer.actions)).not.toContain("Essay draft");
    for (const a of answer.actions) expect(lengthOf(a)).toBeLessThanOrEqual(45);
  });

  it("skips Slipping habits counted by check-off only, and tasks already scheduled", () => {
    const block = { eventId: "ffffffff-ffff-4fff-8fff-ffffffffffff", start: NOW, end: NOW };
    const answer = freeTime(
      request(),
      context({
        busy: twoHoursToday,
        slipping: [slip("Stretch", 20, { checkoffOnly: true })],
        tasks: [
          task("Booked", { block: { ...block, end: at("2026-12-10", "10:00") } as Task["block"] }),
        ],
      }),
    );
    expect(titles(answer.actions)).toEqual(["Rest, phone away", "Walk outside"]);
  });

  it("takes the next day's slot when today has none left", () => {
    const answer = freeTime(
      request(),
      context({ busy: [range("2026-12-09", "14:00", "22:00")], ...pool }),
    );
    expect(answer.picker?.slot?.start).toBe(at("2026-12-10", "08:00"));
    expect(answer.lines[0]).toBe("Tomorrow, 8am to 10pm is free.");
  });

  it("says so, with no actions, when the next 7 days are full", () => {
    const answer = freeTime(
      request(),
      context({ busy: [{ start: NOW, end: at("2026-12-17", "00:00") }], ...pool }),
    );
    expect(answer.lines).toEqual(["There's no free stretch of 45 minutes in the next 7 days."]);
    expect(answer.actions).toEqual([]);
    expect(answer.misfits).toEqual([]);
    expect(answer.picker).toEqual({ slot: null, mood: "any", slots: [] });
  });

  it("reads days in the profile zone, across the end of the year", () => {
    const berlin = "Europe/Berlin" as TimeZoneId;
    const answer = freeTime(
      request(),
      context({ zone: berlin, now: at("2026-12-31", "21:30", berlin), timeFormat: "24h" }),
    );
    expect(answer.picker?.slot).toEqual({
      start: at("2027-01-01", "08:00", berlin),
      end: at("2027-01-01", "22:00", berlin),
    });
    expect(answer.lines[0]).toBe("Tomorrow, 08:00 to 22:00 is free.");
  });

  it("keeps a day's wall-clock window across DST changes", () => {
    // Fall back (2026-11-01) and spring forward (2026-03-08) in New York.
    const fallBack = freeTime(request(), context({ now: at("2026-11-01", "07:00") })).picker?.slot;
    expect(fallBack).toEqual({ start: "2026-11-01T13:00:00Z", end: "2026-11-02T03:00:00Z" });
    const springForward = freeTime(request(), context({ now: at("2026-03-08", "07:00") })).picker
      ?.slot;
    expect(springForward).toEqual({ start: "2026-03-08T12:00:00Z", end: "2026-03-09T02:00:00Z" });
  });

  it("starts the day when off hours end: 07:00 for a 07:00 riser", () => {
    const basics = { ...context().basics, routine: { ...DEFAULT_ROUTINE, up: 420 } };
    const answer = freeTime(request(), context({ basics, now: at("2026-12-10", "05:00") }));
    expect(answer.picker?.slot).toEqual({
      start: at("2026-12-10", "07:00"),
      end: at("2026-12-10", "22:00"),
    });
  });
});

describe("weekRecap", () => {
  const habit = { id: "h1" as HabitId, title: "Gym" } as Habit;
  const goal = (squares: Array<boolean | null>) => ({
    habit,
    color: null,
    cadence: "3 times a week",
    squares,
    streak: 0,
  });

  it("gives Me's lead, up to 3 facts and Open Me", () => {
    const answer = weekRecap(
      context({
        me: {
          lead: "Mostly School this week.",
          bars: [
            { areaId: GYM, name: "School", color: null, thisWeek: 600, average: 900 },
            { areaId: null, name: "No area", color: null, thisWeek: 150, average: 300 },
          ],
          goals: [goal([false, true]), goal([true, null])],
        },
        slipping: [slip("Gym", 9), slip("Guitar", 4)],
      }),
    );
    expect(answer.lines).toEqual([
      "Mostly School this week.",
      "12h 30m so far this week, against 20h by now in a usual week.",
      "You've kept 1 of 2 habits this week.",
      "Gym: 9 days since.",
    ]);
    expect(answer.actions).toEqual([{ label: "Open Me", kind: "open", href: "/me" }]);
    expect(answer.misfits).toEqual([]);
    expect(answer.picker).toBeNull();
  });

  it("reads 'against 10h by now' when this week matches a usual week so far", () => {
    const answer = weekRecap(
      context({
        me: {
          lead: "Mostly School this week.",
          bars: [{ areaId: GYM, name: "School", color: null, thisWeek: 600, average: 600 }],
          goals: [],
        },
      }),
    );
    expect(answer.lines[1]).toBe("10h so far this week, against 10h by now in a usual week.");
  });

  it("leaves out facts it has no data for", () => {
    const answer = weekRecap(context());
    expect(answer.lines).toEqual(["Nothing on your calendar this week yet."]);
    expect(answer.actions).toEqual([{ label: "Open Me", kind: "open", href: "/me" }]);
  });
});
