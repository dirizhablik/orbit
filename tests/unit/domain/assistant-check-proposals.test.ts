import { describe, expect, it } from "vitest";
import {
  AiReplySchema,
  buildSnapshot,
  checkProposals,
  MAX_TAP_WRITES,
  writesOf,
  type AssistantAction,
  type AssistantContext,
} from "@/modules/assistant/domain";
import { basicsBusy, DEFAULT_ROUTINE, type Routine } from "@/modules/basics/domain";
import {
  addDays,
  wallTimeToInstant,
  type CalendarDay,
  type EventRef,
} from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { EventId, Instant, LocalDate, TaskId, TimeZoneId } from "@/modules/shared/domain";
import { makeArea, makeTask } from "../fixtures";

const NY = "America/New_York" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const at = (date: string, time: string, zone: TimeZoneId = NY): Instant => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return wallTimeToInstant(d(date), h * 60 + m, zone);
};
const TOO_MANY = "Too many changes for one tap; ask again for the rest";
const SCHOOL = makeArea();
const OTHER_TASK = "3c4d5e6f-7a8b-4c9d-8e0f-000000000002" as TaskId;

let n = 0;
const event = (
  date: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> = {},
  zone: TimeZoneId = NY,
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
  ref: { kind: "event", id: `ev-${n}` as EventId },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  overdue: false,
  task: null,
  ...over,
});

/**
 * A context as `assistantContext` builds it: `now` (default Wednesday 2027-01-13 10am New York,
 * weeks start Monday), the window's days with `items` on their start date, and `busy` from the
 * timed events plus the placed meals, walks and nights from today on.
 */
function setup(
  items: CalendarItem[] = [],
  opts: {
    now?: Instant;
    zone?: TimeZoneId;
    routine?: Routine;
    tasks?: AssistantContext["tasks"];
  } = {},
) {
  const zone = opts.zone ?? NY;
  const now = opts.now ?? at("2027-01-13", "10:00", zone);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(Date.parse(now));
  const startOf = (i: CalendarItem) =>
    i.timing.kind === "timed"
      ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(Date.parse(i.timing.start))
      : i.timing.kind === "all_day"
        ? i.timing.startDate
        : "";
  const windowDays: CalendarDay[] = [];
  for (let date = addDays(d(today), -7); date <= addDays(d(today), 14); date = addDays(date, 1)) {
    const here = items.filter((i) => startOf(i) === date);
    windowDays.push({
      date,
      allDay: here.filter((i) => i.timing.kind === "all_day"),
      timed: here.filter((i) => i.timing.kind === "timed"),
      due: [],
    });
  }
  const basics = {
    routine: opts.routine ?? DEFAULT_ROUTINE,
    places: [],
    walks: [],
    overrides: [],
    sleepOverrides: [],
  };
  const ahead = windowDays.filter((day) => day.date >= today);
  const ctx: AssistantContext = {
    now,
    zone,
    timeFormat: "12h",
    weekStartsOn: "monday",
    days: ahead.slice(0, 8),
    busy: [
      ...items.flatMap((i) =>
        i.busy && i.timing.kind === "timed" ? [{ start: i.timing.start, end: i.timing.end }] : [],
      ),
      ...basicsBusy(ahead, basics, zone, now),
    ],
    pastBusy: [],
    basics,
    tasks: opts.tasks ?? [],
    slipping: [],
    people: [],
    habits: [],
    areas: [SCHOOL, makeArea({ name: "Old", archivedAt: now })],
    me: { lead: "", bars: [], goals: [] },
    windowDays,
    habitDoneThisWeek: {},
    activityAreaId: null,
  };
  const { snapshot, refs } = buildSnapshot(ctx);
  const check = (proposals: unknown[]) => checkProposals(proposals, refs, ctx, snapshot.window);
  return { ctx, refs, snapshot, check };
}

const add = (start: string, end: string, title = "Study", area: string | null = null) => ({
  kind: "add_event",
  title,
  start,
  end,
  area,
});

describe("checkProposals", () => {
  it("an add inside a free stretch becomes an add_event with the area's id", () => {
    const { check } = setup();
    const out = check([add("2027-01-16 14:00", "2027-01-16 15:30", "Study", "  school ")]);
    expect(out.misfits).toEqual([]);
    expect(out.dropped).toBe(0);
    expect(out.actions).toEqual([
      {
        label: "Add Study, Sat 2pm–3:30pm",
        kind: "add_event",
        event: {
          title: "Study",
          start: at("2027-01-16", "14:00"),
          end: at("2027-01-16", "15:30"),
          lifeAreaId: SCHOOL.id,
        },
      },
    ]);
  });

  it("an archived area isn't matched", () => {
    const { check } = setup();
    const [action] = check([add("2027-01-16 14:00", "2027-01-16 15:00", "Study", "Old")]).actions;
    expect(action).toMatchObject({ kind: "add_event", event: { lifeAreaId: null } });
  });

  it("an unknown id is dropped, not applied to another item", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00")]);
    const out = check([
      { kind: "move_event", event: "e9", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
    ]);
    expect(out).toEqual({ actions: [], misfits: [], dropped: 1 });
  });

  it("a task id given as an event is dropped", () => {
    const { check } = setup([], { tasks: [makeTask()] });
    const out = check([
      { kind: "move_event", event: "t1", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
      { kind: "skip_event", event: "t1", followUp: null },
    ]);
    expect(out).toEqual({ actions: [], misfits: [], dropped: 2 });
  });

  it("an event id given as a task is dropped", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00")]);
    const out = check([{ kind: "schedule_task", task: "e1", start: "2027-01-16 10:00" }]);
    expect(out.dropped).toBe(1);
  });

  it("a block overlapping dinner is a misfit that says so", () => {
    const { check } = setup();
    const out = check([add("2027-01-16 18:00", "2027-01-16 19:00", "Gym")]);
    expect(out.actions).toEqual([]);
    expect(out.misfits).toEqual([{ title: "Add Gym, Sat 6pm–7pm", why: "overlaps dinner" }]);
  });

  it("a block overlapping an event names the event", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00", { title: "Gym" })]);
    const out = check([add("2027-01-16 15:30", "2027-01-16 16:30")]);
    expect(out.misfits[0]?.why).toBe("overlaps Gym");
  });

  it("a block overlapping sleep is a misfit", () => {
    const { check } = setup();
    const out = check([add("2027-01-17 01:00", "2027-01-17 02:00")]);
    expect(out.actions).toEqual([]);
    expect(out.misfits[0]?.why).toBe("overlaps your sleep");
  });

  it("past and out-of-window times are misfits", () => {
    const { check } = setup();
    const out = check([
      add("2027-01-13 08:00", "2027-01-13 09:00"),
      add("2027-01-28 10:00", "2027-01-28 11:00"),
      add("2027-01-16 15:00", "2027-01-16 14:00"),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.misfits.map((m) => m.why)).toEqual([
      "That's in the past",
      "That's past the two weeks I can see",
      "It ends before it starts",
    ]);
  });

  it("a block ending at midnight is next day 00:00 and fits", () => {
    // Up at 8, bed at 2am: awake until 1am.
    const routine = { ...DEFAULT_ROUTINE, bed: 120, heavyAfter: 60 };
    const { check } = setup([], { routine });
    const out = check([add("2027-01-16 23:00", "2027-01-17 00:00")]);
    expect(out.misfits).toEqual([]);
    expect(out.actions[0]).toMatchObject({
      label: "Add Study, Sat 11pm–12am",
      event: { start: at("2027-01-16", "23:00"), end: at("2027-01-17", "00:00") },
    });
  });

  it("a spring-forward 02:30 start lands at 03:30", () => {
    // Up at 2am, bed at 6pm, so the night of the change is awake.
    const routine = { ...DEFAULT_ROUTINE, up: 120, bed: 1080, heavyAfter: 1020 };
    const { check } = setup([], { now: at("2027-03-10", "10:00"), routine });
    const out = check([add("2027-03-14 02:30", "2027-03-14 04:30")]);
    expect(out.misfits).toEqual([]);
    const action = out.actions[0] as Extract<AssistantAction, { kind: "add_event" }>;
    expect(action.event.start).toBe(wallTimeToInstant(d("2027-03-14"), 150, NY));
    expect(action.label).toBe("Add Study, Sun 3:30am–4:30am");
  });

  it("a fall-back 01:30 start takes the first 01:30", () => {
    const routine = { ...DEFAULT_ROUTINE, up: 60, bed: 960, heavyAfter: 900 };
    const { check } = setup([], { now: at("2027-11-03", "10:00"), routine });
    const out = check([add("2027-11-07 01:30", "2027-11-07 02:00")]);
    const action = out.actions[0] as Extract<AssistantAction, { kind: "add_event" }>;
    expect(action.event.start).toBe("2027-11-07T05:30:00Z");
    // The repeated hour is inside it: 01:30 EDT to 02:00 EST is 90 minutes.
    expect(Date.parse(action.event.end) - Date.parse(action.event.start)).toBe(90 * 60_000);
  });

  it("reads wall times in the profile zone across the year's end", () => {
    // Wednesday 2027-12-29 in Tokyo; the window runs into 2028.
    const { check } = setup([], { now: at("2027-12-29", "10:00", TOKYO), zone: TOKYO });
    const out = check([add("2028-01-01 14:00", "2028-01-01 15:00")]);
    expect(out.misfits).toEqual([]);
    expect(out.actions[0]).toMatchObject({
      label: "Add Study, Sat 2pm–3pm",
      event: { start: "2028-01-01T05:00:00Z" },
    });
  });

  it("moving an all-day event is a misfit", () => {
    const holiday = event("2027-01-16", "00:00", "00:00", {
      title: "Trip",
      timing: { kind: "all_day", startDate: d("2027-01-16"), endDate: d("2027-01-17") },
    });
    const { check } = setup([holiday]);
    const out = check([
      { kind: "move_event", event: "e1", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
    ]);
    expect(out.actions).toEqual([]);
    expect(out.misfits).toEqual([
      { title: "Move Trip to Sat 10am–11am", why: "Orbit can only move timed events" },
    ]);
  });

  it("skipping an all-day event has no old time to show", () => {
    const trip = event("2027-01-16", "00:00", "00:00", {
      title: "Trip",
      timing: { kind: "all_day", startDate: d("2027-01-16"), endDate: d("2027-01-17") },
    });
    const { check } = setup([trip]);
    const [action] = check([{ kind: "skip_event", event: "e1", followUp: null }]).actions;
    expect(action).toMatchObject({ kind: "cancel_event", was: null });
  });

  it("moving an occurrence targets the occurrence", () => {
    const ref: EventRef = {
      kind: "occurrence",
      seriesId: "ev-series" as EventId,
      originalStart: at("2027-01-16", "15:00"),
    };
    const gym = event("2027-01-16", "15:00", "16:00", { title: "Gym", ref });
    const { check } = setup([gym]);
    const out = check([
      { kind: "move_event", event: "e1", start: "2027-01-16 15:30", end: "2027-01-16 16:30" },
    ]);
    // Its own old time doesn't count against it.
    expect(out.misfits).toEqual([]);
    expect(out.actions).toEqual([
      {
        label: "Move Gym to Sat 3:30pm–4:30pm",
        kind: "edit_event",
        target: ref,
        itemKey: gym.key,
        start: at("2027-01-16", "15:30"),
        end: at("2027-01-16", "16:30"),
        title: "Gym",
        lifeAreaId: gym.lifeAreaId,
        was: { start: at("2027-01-16", "15:00"), end: at("2027-01-16", "16:00") },
      },
    ]);
  });

  it("skipping an imported event deletes Orbit's copy, like an Orbit event; the follow-up rides along", () => {
    const yoga = event("2027-01-16", "10:00", "11:00", {
      title: "Yoga",
      origin: { provider: "google", calendarName: "Personal" },
    });
    const essay = event("2027-01-16", "12:00", "13:00", {
      title: "Essay due",
      origin: { provider: "canvas", calendarName: "Canvas" },
    });
    const party = event("2027-01-16", "20:00", "21:30", {
      title: "Party",
      lifeAreaId: SCHOOL.id,
    });
    const { check } = setup([yoga, essay, party]);
    const out = check([
      { kind: "skip_event", event: "e1", followUp: null },
      { kind: "skip_event", event: "e2", followUp: null },
      { kind: "skip_event", event: "e3", followUp: "Text Sam" },
    ]);
    expect(out.misfits).toEqual([]);
    expect(out.actions).toEqual([
      {
        label: "Skip Yoga",
        kind: "cancel_event",
        target: yoga.ref,
        itemKey: yoga.key,
        was: { start: at("2027-01-16", "10:00"), end: at("2027-01-16", "11:00") },
        followUp: null,
      },
      {
        label: "Skip Essay due",
        kind: "cancel_event",
        target: essay.ref,
        itemKey: essay.key,
        was: { start: at("2027-01-16", "12:00"), end: at("2027-01-16", "13:00") },
        followUp: null,
      },
      {
        label: "Skip Party",
        kind: "cancel_event",
        target: party.ref,
        itemKey: party.key,
        was: { start: at("2027-01-16", "20:00"), end: at("2027-01-16", "21:30") },
        followUp: { title: "Text Sam", lifeAreaId: SCHOOL.id },
      },
    ]);
  });

  it("a skip without a follow-up adds no task", () => {
    const { check } = setup([event("2027-01-16", "20:00", "21:00", { title: "Party" })]);
    const [action] = check([{ kind: "skip_event", event: "e1", followUp: null }]).actions;
    expect(action).toMatchObject({ kind: "cancel_event", followUp: null });
    expect(writesOf(action!)).toBe(1);
  });

  it("moving an imported event is allowed, as the editor allows", () => {
    const yoga = event("2027-01-16", "10:00", "11:00", {
      origin: { provider: "google", calendarName: "Personal" },
    });
    const { check } = setup([yoga]);
    const out = check([
      { kind: "move_event", event: "e1", start: "2027-01-16 14:00", end: "2027-01-16 15:00" },
    ]);
    expect(out.actions[0]?.kind).toBe("edit_event");
  });

  it("a scheduled task's block is its estimate long", () => {
    const task = makeTask({ title: "Essay", estimateMinutes: 90, lifeAreaId: SCHOOL.id });
    const { check } = setup([], {
      tasks: [task, makeTask({ id: OTHER_TASK, title: "Read", estimateMinutes: null })],
    });
    const out = check([
      { kind: "schedule_task", task: "t1", start: "2027-01-15 14:00" },
      { kind: "schedule_task", task: "t2", start: "2027-01-15 16:00" },
    ]);
    expect(out.misfits).toEqual([]);
    expect(out.actions).toEqual([
      {
        label: "Schedule Essay, Fri 2pm",
        kind: "schedule_task",
        taskId: task.id,
        title: "Essay",
        start: at("2027-01-15", "14:00"),
        end: at("2027-01-15", "15:30"),
        lifeAreaId: SCHOOL.id,
      },
      // No estimate: the scheduler's default hour.
      expect.objectContaining({ title: "Read", end: at("2027-01-15", "17:00") }),
    ]);
  });

  it("Study fits only once Gym moves: it needs the move", () => {
    const gym = event("2027-01-16", "15:00", "16:00", { title: "Gym" });
    const { check } = setup([gym]);
    const move = {
      kind: "move_event",
      event: "e1",
      start: "2027-01-16 20:00",
      end: "2027-01-16 21:00",
    };
    const out = check([
      move,
      add("2027-01-16 15:00", "2027-01-16 16:00"),
      add("2027-01-16 10:00", "2027-01-16 11:00", "Read"),
    ]);
    expect(out.misfits).toEqual([]);
    expect(out.actions.map((a) => a.needs)).toEqual([undefined, [0], undefined]);

    // The move can come after what needs it.
    const later = check([add("2027-01-16 15:00", "2027-01-16 16:00"), move]);
    expect(later.actions.map((a) => a.needs)).toEqual([[1], undefined]);
  });

  it("needs include what a need needs, dependencies first", () => {
    const yoga = event("2027-01-16", "10:00", "11:00", { title: "Yoga" });
    const gym = event("2027-01-16", "15:00", "16:00", { title: "Gym" });
    const { check } = setup([yoga, gym]);
    const out = check([
      add("2027-01-16 15:00", "2027-01-16 16:00"),
      { kind: "move_event", event: "e2", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
      { kind: "move_event", event: "e1", start: "2027-01-16 20:00", end: "2027-01-16 21:00" },
    ]);
    expect(out.misfits).toEqual([]);
    // Study sits on Gym's old time, Gym on Yoga's: Yoga moves first, then Gym, then Study.
    expect(out.actions.map((a) => a.needs)).toEqual([[2, 1], [2], undefined]);
  });

  it("a swap needs each other without looping", () => {
    const yoga = event("2027-01-16", "10:00", "11:00", { title: "Yoga" });
    const gym = event("2027-01-16", "15:00", "16:00", { title: "Gym" });
    const { check } = setup([yoga, gym]);
    const out = check([
      { kind: "move_event", event: "e1", start: "2027-01-16 15:00", end: "2027-01-16 16:00" },
      { kind: "move_event", event: "e2", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
    ]);
    expect(out.actions.map((a) => a.needs)).toEqual([[1], [0]]);
  });

  it("a block on a skipped event's time needs the skip", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00", { title: "Gym" })]);
    const out = check([
      add("2027-01-16 15:00", "2027-01-16 16:00"),
      { kind: "skip_event", event: "e1", followUp: null },
    ]);
    expect(out.actions.map((a) => a.needs)).toEqual([[1], undefined]);
  });

  it("a move that doesn't fit frees nothing", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00", { title: "Gym" })]);
    const out = check([
      // Onto dinner: a misfit, so Gym stays at 3pm.
      { kind: "move_event", event: "e1", start: "2027-01-16 18:00", end: "2027-01-16 19:00" },
      add("2027-01-16 15:00", "2027-01-16 16:00"),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.misfits.map((m) => m.why)).toEqual(["overlaps dinner", "overlaps Gym"]);
  });

  it("two proposals for the same free time: the second is a misfit", () => {
    const { check } = setup();
    const out = check([
      add("2027-01-16 14:00", "2027-01-16 15:00", "Study"),
      add("2027-01-16 14:30", "2027-01-16 15:30", "Read"),
    ]);
    expect(out.actions.map((a) => a.label)).toEqual(["Add Study, Sat 2pm–3pm"]);
    expect(out.misfits).toEqual([{ title: "Add Read, Sat 2:30pm–3:30pm", why: "overlaps Study" }]);
  });

  it("an unknown area makes an event area-less but a habit a misfit", () => {
    const { check } = setup();
    const out = check([
      add("2027-01-16 14:00", "2027-01-16 15:00", "Study", "Nope"),
      { kind: "add_task", title: "Call mom", area: "Nope" },
      { kind: "start_habit", title: "Run", area: "Nope", timesPerWeek: 3 },
      { kind: "start_habit", title: "Read", area: "School", timesPerWeek: 3 },
    ]);
    expect(out.actions).toEqual([
      expect.objectContaining({
        kind: "add_event",
        event: expect.objectContaining({ lifeAreaId: null }),
      }),
      { label: "Add to Inbox: Call mom", kind: "add_task", title: "Call mom", lifeAreaId: null },
      {
        label: "Start a habit: Read, 3× a week",
        kind: "create_habit",
        title: "Read",
        lifeAreaId: SCHOOL.id,
        timesPerWeek: 3,
      },
    ]);
    expect(out.misfits).toEqual([
      { title: "Start a habit: Run, 3× a week", why: "No area called Nope" },
    ]);
  });

  /** 30-minute adds, two a morning, from Thursday on. */
  const adds = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const date = addDays(d("2027-01-14"), Math.floor(i / 2));
      const hour = i % 2 === 0 ? "09" : "10";
      return add(`${date} ${hour}:00`, `${date} ${hour}:30`, `Block ${i + 1}`);
    });

  it("25 adds keep 20 writes and list the rest", () => {
    const { check } = setup([event("2027-01-13", "20:00", "21:00", { title: "Party" })]);
    const out = check(adds(25));
    expect(out.actions).toHaveLength(MAX_TAP_WRITES);
    expect(out.misfits).toHaveLength(5);
    expect(out.misfits.every((m) => m.why === TOO_MANY)).toBe(true);
    expect(out.misfits[0]?.title).toMatch(/^Add Block 21,/);

    // A skip with a follow-up is two writes: 18 adds fit after it.
    const skipFirst = check([
      { kind: "skip_event", event: "e1", followUp: "Text Sam" },
      ...adds(25),
    ]);
    expect(skipFirst.actions).toHaveLength(19);
    expect(skipFirst.actions.reduce((sum, a) => sum + writesOf(a), 0)).toBe(MAX_TAP_WRITES);
    expect(skipFirst.misfits).toHaveLength(7);
  });

  it("what needs a capped-out change is capped out too", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00", { title: "Gym" })]);
    const out = check([
      ...adds(19),
      add("2027-01-16 15:00", "2027-01-16 16:00", "Study"),
      // Two writes: past the cap, so Study, which needs it, goes too.
      { kind: "skip_event", event: "e1", followUp: "Text Sam" },
    ]);
    expect(out.actions).toHaveLength(19);
    expect(out.misfits).toEqual([
      { title: "Add Study, Sat 3pm–4pm", why: TOO_MANY },
      { title: "Skip Gym", why: TOO_MANY },
    ]);
  });

  it("one malformed proposal doesn't sink the others", () => {
    const { check } = setup();
    const out = check([
      {
        kind: "add_event",
        title: "",
        start: "2027-01-16 10:00",
        end: "2027-01-16 11:00",
        area: null,
      },
      { kind: "teleport" },
      "Study",
      add("2027-01-16 24:00", "2027-01-16 25:00"),
      add("2027-02-30 10:00", "2027-02-30 11:00"),
      { kind: "start_habit", title: "Run", area: "School", timesPerWeek: 15 },
      add("2027-01-16 14:00", "2027-01-16 15:00"),
    ]);
    expect(out.dropped).toBe(6);
    expect(out.actions).toHaveLength(1);
  });

  it("a missing area or follow-up is null, not a dropped proposal", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00")]);
    const out = check([
      { kind: "add_event", title: "Study", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
      { kind: "skip_event", event: "e1" },
      { kind: "add_task", title: "Call Sam" },
    ]);
    expect(out.dropped).toBe(0);
    expect(out.actions).toMatchObject([
      { kind: "add_event", event: { lifeAreaId: null } },
      { kind: "cancel_event", followUp: null },
      { kind: "add_task", lifeAreaId: null },
    ]);
  });

  it("only the first 50 proposals are checked; the rest are dropped", () => {
    const { check } = setup();
    const out = check([
      ...Array(50).fill({ kind: "teleport" }),
      add("2027-01-16 14:00", "2027-01-16 15:00"),
      add("2027-01-16 16:00", "2027-01-16 17:00"),
    ]);
    expect(out).toEqual({ actions: [], misfits: [], dropped: 52 });
  });

  it("the same event changed twice: the second is dropped", () => {
    const { check } = setup([event("2027-01-16", "15:00", "16:00")]);
    const out = check([
      { kind: "skip_event", event: "e1", followUp: null },
      { kind: "move_event", event: "e1", start: "2027-01-16 10:00", end: "2027-01-16 11:00" },
    ]);
    expect(out.actions.map((a) => a.kind)).toEqual(["cancel_event"]);
    expect(out.dropped).toBe(1);
  });
});

describe("AiReplySchema", () => {
  it("keeps proposals unparsed; an empty message fails", () => {
    const reply = { message: "Here's a plan.", asks: false, proposals: [{ kind: "x" }] };
    expect(AiReplySchema.parse(reply)).toEqual(reply);
    expect(AiReplySchema.safeParse({ ...reply, message: "" }).success).toBe(false);
  });

  it("a missing asks is false and missing proposals are none", () => {
    expect(AiReplySchema.parse({ message: "Hi" })).toEqual({
      message: "Hi",
      asks: false,
      proposals: [],
    });
  });

  it("a message past 2000 characters is clipped at a line end, or at 2000 in one long line", () => {
    const line = "x".repeat(999);
    const lines = `${line}\n${line}\n${line}`; // the third line would end past 2000
    expect(AiReplySchema.parse({ message: lines }).message).toBe(`${line}\n${line}`);
    expect(AiReplySchema.parse({ message: "y".repeat(2500) }).message).toBe("y".repeat(2000));
  });

  it("more than 50 proposals are kept for checkProposals to count", () => {
    const proposals = Array(60).fill({});
    expect(AiReplySchema.parse({ message: "Hi", proposals }).proposals).toHaveLength(60);
  });
});

describe("writesOf", () => {
  it("counts the writes a tap makes", () => {
    const target: EventRef = { kind: "event", id: "ev" as EventId };
    const followUp = { title: "Text Sam", lifeAreaId: null };
    expect(
      writesOf({ label: "", kind: "cancel_event", target, itemKey: "k", was: null, followUp }),
    ).toBe(2);
    expect(writesOf({ label: "", kind: "add_task", title: "x", lifeAreaId: null })).toBe(1);
    expect(writesOf({ label: "", kind: "schedule_tasks", tasks: [] })).toBe(0);
    expect(writesOf({ label: "", kind: "open", href: "/me" })).toBe(0);
  });
});
