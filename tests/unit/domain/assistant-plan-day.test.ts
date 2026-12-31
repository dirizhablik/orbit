import { describe, expect, it } from "vitest";
import {
  MAX_TAP_WRITES,
  planDay,
  type AssistantAction,
  type AssistantContext,
  type AssistantRequest,
  type TaskBooking,
} from "@/modules/assistant/domain";
import { DEFAULT_ROUTINE, type Routine } from "@/modules/basics/domain";
import { wallTimeToInstant } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type {
  EventId,
  Instant,
  InstantRange,
  LifeAreaId,
  LocalDate,
  TaskId,
  TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

const NY = "America/New_York" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const STUDY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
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

// Wednesday 2026-12-09, 2:05pm in New York.
const NOW = at("2026-12-09", "14:05");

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
  createdAt: "2026-12-01T00:00:00Z" as Instant,
  ...over,
});
const dueOn = (date: string) => ({ kind: "date", date: d(date), timeZone: NY }) as const;

const context = (
  over: Partial<AssistantContext> = {},
  routine: Routine = DEFAULT_ROUTINE,
): AssistantContext => ({
  now: NOW,
  zone: NY,
  timeFormat: "12h",
  weekStartsOn: "monday",
  days: [],
  busy: [],
  pastBusy: [],
  basics: { routine, places: [], walks: [], overrides: [], sleepOverrides: [] },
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

const request = (when: AssistantRequest["when"] = null): AssistantRequest => ({
  intent: "plan_day",
  when,
  mood: null,
  activity: null,
  timesPerWeek: null,
  minutes: null,
  eventRef: null,
});
const tomorrow = request({ day: d("2026-12-10"), minute: null });

const booked = (actions: AssistantAction[]): TaskBooking[] =>
  actions.flatMap((a) => (a.kind === "schedule_task" ? [a] : []));
const overlaps = (a: InstantRange, b: InstantRange) =>
  Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

describe("planDay", () => {
  it("places today's tasks from now, rounded up, with one Add each and Add all", () => {
    const tasks = [task("Essay outline"), task("Email advisor", { estimateMinutes: 30 })];
    const answer = planDay(request(), context({ tasks }));
    expect(answer.lines).toEqual(["Today, 2 tasks fit between 2:30pm and 4pm."]);
    expect(answer.actions[0]).toEqual({
      label: "Add all",
      kind: "schedule_tasks",
      tasks: booked(answer.actions).map(({ taskId, title, start, end, lifeAreaId }) => ({
        taskId,
        title,
        start,
        end,
        lifeAreaId,
      })),
    });
    expect(answer.actions.slice(1)).toEqual([
      {
        label: "Add",
        detail: "2:30pm to 3:30pm",
        kind: "schedule_task",
        taskId: tasks[0]!.id,
        title: "Essay outline",
        start: at("2026-12-09", "14:30"),
        end: at("2026-12-09", "15:30"),
        lifeAreaId: null,
      },
      {
        label: "Add",
        detail: "3:30pm to 4pm",
        kind: "schedule_task",
        taskId: tasks[1]!.id,
        title: "Email advisor",
        start: at("2026-12-09", "15:30"),
        end: at("2026-12-09", "16:00"),
        lifeAreaId: null,
      },
    ]);
    expect(answer.misfits).toEqual([]);
    expect(answer.picker).toBeNull();
  });

  it("at 11pm places nothing and says it's too late", () => {
    const tasks = [task("Essay outline"), task("Email advisor")];
    const answer = planDay(request(), context({ now: at("2026-12-09", "23:00"), tasks }));
    expect(answer.actions).toEqual([]);
    expect(answer.lines).toEqual(["It's too late to plan today. Orbit plans until 10pm."]);
    expect(answer.misfits.map((m) => m.title)).toEqual(["Essay outline", "Email advisor"]);
  });

  it("lists every task as a misfit on a full day", () => {
    const tasks = [task("Essay outline"), task("Email advisor", { estimateMinutes: 15 })];
    const answer = planDay(
      tomorrow,
      context({ tasks, busy: [range("2026-12-10", "00:00", "23:59")] }),
    );
    expect(answer.actions).toEqual([]);
    expect(answer.lines).toEqual(["Tomorrow has no room for your 2 tasks."]);
    expect(answer.misfits).toEqual([
      { title: "Essay outline", why: "Needs 1h, no free stretch that long is left" },
      { title: "Email advisor", why: "Needs 15m, no free stretch that long is left" },
    ]);
  });

  it("never overlaps events, meals or each other, even partly", () => {
    // An event 2:45–3:15, another 4:30–6, and dinner 6:30–7:15.
    const busy = [
      range("2026-12-09", "14:45", "15:15"),
      range("2026-12-09", "18:30", "19:15"),
      range("2026-12-09", "16:30", "18:00"),
    ];
    const tasks = ["A", "B", "C", "D"].map((t) => task(t));
    const answer = planDay(request(), context({ tasks, busy }));
    const blocks = booked(answer.actions);
    expect(blocks.map((b) => b.start)).toEqual([
      at("2026-12-09", "15:30"),
      at("2026-12-09", "19:30"),
      at("2026-12-09", "20:30"),
    ]);
    for (const b of blocks) {
      expect(busy.some((r) => overlaps(b, r))).toBe(false);
      expect(blocks.some((o) => o !== b && overlaps(b, o))).toBe(false);
    }
    expect(answer.lines).toEqual(["Today, 3 of your 4 tasks fit between 3:30pm and 9:30pm."]);
    expect(answer.misfits).toEqual([
      { title: "D", why: "Needs 1h, no free stretch that long is left" },
    ]);
  });

  it("never ends a block past the routine's slot end (bedtime less an hour)", () => {
    const routine = { ...DEFAULT_ROUTINE, bed: 1320 }; // bed 10pm: blocks end by 9pm
    const answer = planDay(
      request(),
      context({ now: at("2026-12-09", "19:30"), tasks: [task("A"), task("B")] }, routine),
    );
    expect(booked(answer.actions).map((b) => [b.start, b.end])).toEqual([
      [at("2026-12-09", "19:30"), at("2026-12-09", "20:30")],
    ]);
    expect(answer.misfits.map((m) => m.title)).toEqual(["B"]);
  });

  it("starts tomorrow's plan on the first half hour after the routine's up time", () => {
    const routine = { ...DEFAULT_ROUTINE, up: 435 }; // 7:15am: off hours end there
    const answer = planDay(tomorrow, context({ tasks: [task("A"), task("B")] }, routine));
    expect(booked(answer.actions).map((b) => b.start)).toEqual([
      at("2026-12-10", "07:30"),
      at("2026-12-10", "08:30"),
    ]);
    expect(answer.lines[0]).toBe("Tomorrow, 2 tasks fit between 7:30am and 9:30am.");
  });

  it("plans a night shift's early morning and never its sleep", () => {
    // Up 15:00, bed 07:00, no heavy work after 05:00: off 05:00 to 15:00.
    const routine = { ...DEFAULT_ROUTINE, up: 900, bed: 420, heavyAfter: 300 };
    const tasks = ["A", "B", "C"].map((t) => task(t, { estimateMinutes: 120 }));
    const answer = planDay(tomorrow, context({ tasks }, routine));
    expect(booked(answer.actions).map((b) => b.start)).toEqual([
      at("2026-12-10", "00:00"),
      at("2026-12-10", "02:00"),
      at("2026-12-10", "15:00"),
    ]);
  });

  it("puts tasks due today first, then later dues, then undated ones oldest first", () => {
    const tasks = [
      task("New undated", { createdAt: "2026-12-08T00:00:00Z" as Instant }),
      task("Due Friday", { due: dueOn("2026-12-11") }),
      task("Old undated", { createdAt: "2026-11-01T00:00:00Z" as Instant }),
      task("Due today", { due: dueOn("2026-12-09") }),
    ];
    const answer = planDay(request(), context({ tasks }));
    expect(booked(answer.actions).map((b) => b.title)).toEqual([
      "Due today",
      "Due Friday",
      "Old undated",
      "New undated",
    ]);
  });

  it("takes only unscheduled open tasks, due within 7 days or undated", () => {
    const tasks = [
      task("Undated"),
      task("Due in 7 days", { due: dueOn("2026-12-16") }),
      task("Due in 8 days", { due: dueOn("2026-12-17") }),
      task("Already booked", {
        block: {
          eventId: "ffffffff-ffff-4fff-8fff-ffffffffffff" as EventId,
          start: at("2026-12-10", "10:00"),
          end: at("2026-12-10", "11:00"),
        },
      }),
      task("Canvas, past due", { source: "canvas", due: dueOn("2026-12-08") }),
      task("Done", { status: "done" }),
    ];
    const answer = planDay(request(), context({ tasks }));
    expect(booked(answer.actions).map((b) => b.title)).toEqual(["Due in 7 days", "Undated"]);
    expect(answer.misfits).toEqual([]);
  });

  it("uses the default task length without an estimate and books the task's area", () => {
    const areas = [{ id: STUDY, name: "Study", archivedAt: null } as unknown as LifeArea];
    const tasks = [task("Read chapter", { estimateMinutes: null, lifeAreaId: STUDY })];
    const [block] = booked(planDay(tomorrow, context({ tasks, areas })).actions);
    expect(block).toMatchObject({ lifeAreaId: STUDY, start: at("2026-12-10", "08:00") });
    expect(Date.parse(block!.end) - Date.parse(block!.start)).toBe(60 * 60_000);
  });

  it("books at most one tap's writes; the rest wait as misfits", () => {
    const tasks = Array.from({ length: MAX_TAP_WRITES + 3 }, (_, i) =>
      task(`Reply ${i + 1}`, { estimateMinutes: 30 }),
    );
    const answer = planDay(tomorrow, context({ tasks }));
    const all = answer.actions.find((a) => a.kind === "schedule_tasks");
    expect(all?.kind === "schedule_tasks" && all.tasks).toHaveLength(MAX_TAP_WRITES);
    expect(booked(answer.actions)).toHaveLength(MAX_TAP_WRITES);
    expect(answer.misfits).toEqual(
      ["Reply 21", "Reply 22", "Reply 23"].map((title) => ({
        title,
        why: `One plan books up to ${MAX_TAP_WRITES} tasks`,
      })),
    );
  });

  it("offers no Add all for a single task", () => {
    const answer = planDay(request(), context({ tasks: [task("A")] }));
    expect(answer.actions.map((a) => a.label)).toEqual(["Add"]);
    expect(answer.lines).toEqual(["Today, 1 task fits between 2:30pm and 3:30pm."]);
  });

  it("starts from an asked time ('plan my evening')", () => {
    const answer = planDay(
      request({ day: d("2026-12-10"), minute: 17 * 60 }),
      context({ tasks: [task("A")] }),
    );
    expect(booked(answer.actions)[0]?.start).toBe(at("2026-12-10", "17:00"));
  });

  it("says so when nothing needs a time", () => {
    const answer = planDay(request(), context());
    expect(answer).toEqual({
      lines: ["Nothing in your Inbox needs a time."],
      actions: [],
      misfits: [],
      picker: null,
    });
  });

  it("plans the spring-forward day on local wall time", () => {
    // 2026-03-08: New York jumps from 2am to 3am; 8am is EDT (12:00Z).
    const answer = planDay(
      request({ day: d("2026-03-08"), minute: null }),
      context({ now: at("2026-03-07", "20:00"), tasks: [task("A")] }),
    );
    expect(booked(answer.actions)[0]?.start).toBe("2026-03-08T12:00:00Z");
  });

  it("reads the day in the profile zone, not the machine's", () => {
    // 11:30pm Dec 9 in New York is already 1:30pm Dec 10 in Tokyo.
    const answer = planDay(
      request(),
      context({ zone: TOKYO, now: at("2026-12-09", "23:30"), tasks: [task("A")] }),
    );
    expect(booked(answer.actions)[0]?.start).toBe(at("2026-12-10", "13:30", TOKYO));
  });
});
