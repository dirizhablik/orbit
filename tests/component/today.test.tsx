import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider, type EditorActions } from "@/components/editor/editor-provider";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import {
  TaskIdSchema,
  type EventId,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { makeArea, makeTask } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-07" as LocalDate;
const TOMORROW = "2026-12-08" as LocalDate;
const SCHOOL = "00000000-0000-4000-8000-000000000001" as LifeAreaId;
const SLEEP = "00000000-0000-4000-8000-0000000000b1" as LifeAreaId;
const AREAS = [makeArea({ id: SCHOOL, name: "School", color: "#3563d9" })];

const base = (over: Partial<CalendarItem>): CalendarItem => ({
  key: over.title ?? "x",
  kind: "event",
  title: "x",
  timing: { kind: "all_day", startDate: DATE, endDate: "2026-12-08" as LocalDate },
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
  ...over,
});
const empty = (date: LocalDate = DATE): CalendarDay => ({ date, allDay: [], timed: [], due: [] });

interface TaskList {
  needsTime: Task[];
  slots: Record<TaskId, Instant | null>;
  canvas: Task[];
  asOf: number;
}
const NO_TASKS: TaskList = { needsTime: [], slots: {}, canvas: [], asOf: 0 };

function fakeActions() {
  return {
    schedule: vi.fn(async () => ({
      ok: true as const,
      savedAt: 1,
      id: EV as never,
      undo: { kind: "delete" as const, eventId: EV },
    })),
    setTaskDone: vi.fn(async () => ({
      ok: true as const,
      savedAt: 1,
      undo: { kind: "task_patch" as const, taskId: tid(1), fields: { status: "todo" } },
    })),
  } as unknown as EditorActions & Record<"schedule" | "setTaskDone", ReturnType<typeof vi.fn>>;
}

function renderToday(
  day: CalendarDay,
  dueItems: CalendarItem[] = [],
  tasks: TaskList = NO_TASKS,
  actions: EditorActions = {} as EditorActions,
  areas = AREAS,
  date = DATE,
) {
  return render(
    <EditorProvider actions={actions}>
      <TodayView
        date={date}
        today={DATE}
        now={Date.now()}
        day={day}
        dueDays={[{ ...empty(), due: dueItems }]}
        showDue={dueItems.length > 0}
        tasks={tasks}
        areas={areas}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
      />
    </EditorProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-07T15:20:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("TodayView", () => {
  it("draws events lighter when their only area is switched off", () => {
    const off = [makeArea({ id: SLEEP, name: "Sleep", color: "#3563d9", counts: false })];
    const timed = base({
      title: "Nap",
      lifeAreaId: SLEEP,
      timing: {
        kind: "timed",
        start: "2026-12-07T15:00:00.000Z" as Instant,
        end: "2026-12-07T16:00:00.000Z" as Instant,
      },
    });
    const allDay = base({ title: "Retreat", lifeAreaId: SLEEP });
    renderToday(
      { ...empty(), timed: [timed], allDay: [allDay] },
      [],
      NO_TASKS,
      {} as EditorActions,
      off,
    );
    expect(screen.getByRole("button", { name: /^Nap/ }).parentElement).toHaveAttribute(
      "data-counts",
      "false",
    );
    expect(screen.getByRole("button", { name: /^Retreat/ })).toHaveAttribute(
      "data-counts",
      "false",
    );
  });

  it('draws every hour from 12am to 11pm and "Nothing planned." for an empty day', () => {
    renderToday(empty());
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).getByText("12am")).toBeInTheDocument();
    expect(within(timeline).getByText("2am")).toBeInTheDocument();
    expect(within(timeline).getByText("11pm")).toBeInTheDocument();
    expect(screen.getByText("Nothing planned.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Monday, Dec 7");
  });

  it("today opens scrolled to now (10:20am), an hour of margin above", () => {
    renderToday(empty());
    expect(screen.getByRole("region", { name: "Timeline" }).scrollTop).toBe(620 - 60);
  });

  it("an empty day that isn't today opens scrolled to the wake hour, 8am", () => {
    renderToday(empty(TOMORROW), [], NO_TASKS, {} as EditorActions, AREAS, TOMORROW);
    expect(screen.getByRole("region", { name: "Timeline" }).scrollTop).toBe(480 - 60);
  });

  it("an all-day event is in the all-day row, not on the timeline", () => {
    renderToday({ ...empty(), allDay: [base({ title: "Reading day" })] });
    const allDay = screen.getByRole("region", { name: "All day" });
    expect(within(allDay).getByRole("button", { name: /Reading day/ })).toBeInTheDocument();
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).queryByText("Reading day")).toBeNull();
    expect(screen.queryByText("Nothing planned.")).toBeNull();
  });

  it("the Due list marks a past item Overdue", () => {
    const due = (title: string, at: string, date: string, overdue: boolean) =>
      base({
        key: title,
        kind: "due",
        title,
        origin: { provider: "canvas", calendarName: "Canvas" },
        sourceColor: null,
        busy: false,
        overdue,
        timing: { kind: "due", at: at as Instant, date: date as LocalDate },
      });
    renderToday(empty(), [
      due("Algorithms reading quiz", "2026-12-05T04:59:00Z", "2026-12-04", true),
      due("Systems problem set", "2026-12-12T04:59:00Z", "2026-12-11", false),
    ]);
    const list = screen.getByRole("region", { name: "Due from Canvas" });
    const row = (title: string) => within(list).getByRole("button", { name: title }).closest("li");
    expect(row("Algorithms reading quiz")).toHaveTextContent("Overdue");
    expect(row("Systems problem set")).toHaveTextContent("Fri 11:59pm");
  });

  it("clicking a block opens its card; Escape closes it and focus is back on the block", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderToday({
      ...empty(),
      timed: [
        base({
          title: "Linear Algebra final",
          lifeAreaId: SCHOOL,
          timing: {
            kind: "timed",
            start: "2026-12-07T19:00:00Z" as Instant,
            end: "2026-12-07T21:00:00Z" as Instant,
          },
        }),
      ],
    });
    expect(screen.getByText("2h planned")).toBeInTheDocument();
    const block = screen.getByRole("button", { name: "Linear Algebra final, 2pm to 4pm, School" });
    await user.click(block);
    const card = screen.getByRole("dialog", { name: "Edit event" });
    expect(card).toContainElement(document.activeElement as HTMLElement); // focus moves into it
    expect(within(card).getByLabelText("Title")).toHaveValue("Linear Algebra final");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(block).toHaveFocus();
  });

  it("shows the Now strip on today only", () => {
    renderToday(empty());
    expect(screen.getByText("Nothing else today.")).toBeInTheDocument();
  });
});

const tid = (n: number) => TaskIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const EV = "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as EventId;
const EV_OLD = "8c9d0e1f-2a3b-4c4d-9e5f-6a7b8c9d0e1f" as EventId;
const THU_9AM = "2026-12-10T14:00:00Z" as Instant;
const THU_11AM = "2026-12-10T16:00:00Z" as Instant;
const groceries = makeTask({ id: tid(1), title: "Buy groceries", estimateMinutes: 30 });
// Canvas: one with a work block Thursday 3pm (ahead), one whose block last Tuesday 3pm ended.
const pset = makeTask({
  id: tid(2),
  title: "Systems problem set",
  source: "canvas",
  estimateMinutes: null,
  block: {
    eventId: EV,
    start: "2026-12-10T20:00:00Z" as Instant,
    end: "2026-12-10T21:00:00Z" as Instant,
  },
});
const quiz = makeTask({
  id: tid(3),
  title: "Algorithms reading quiz",
  source: "canvas",
  estimateMinutes: null,
  block: {
    eventId: EV_OLD,
    start: "2026-12-01T20:00:00Z" as Instant,
    end: "2026-12-01T21:00:00Z" as Instant,
  },
});
const dueOf = (task: Task, at: string, date: string, missed: boolean): CalendarItem =>
  base({
    key: `task:${task.id}`,
    kind: "due",
    title: task.title,
    origin: { provider: "canvas", calendarName: "Canvas" },
    busy: false,
    lifeAreaId: SCHOOL,
    timing: { kind: "due", at: at as Instant, date: date as LocalDate },
    task: { id: task.id, done: false, blockStart: task.block?.start ?? null, missed },
  });
const psetDue = dueOf(pset, "2026-12-12T04:59:00Z", "2026-12-11", false);
const quizDue = dueOf(quiz, "2026-12-10T04:59:00Z", "2026-12-09", true);
const TASKS: TaskList = {
  needsTime: [groceries],
  slots: { [tid(1)]: THU_9AM, [tid(3)]: THU_11AM },
  canvas: [pset, quiz],
  asOf: 0,
};
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const rowOf = (title: string) => screen.getByRole("button", { name: title }).closest("li")!;

describe("Today's side column", () => {
  it("shows Not scheduled yet, then Due from Canvas, with their rows", () => {
    renderToday(empty(), [psetDue, quizDue], TASKS);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Not scheduled yet", "Due from Canvas"]);
    const list = screen.getByRole("region", { name: "Not scheduled yet" });
    expect(
      within(list).getByText(
        "Drag into a free slot, or press Schedule to take the first one that fits.",
      ),
    ).toBeInTheDocument();
    const row = rowOf("Buy groceries");
    expect(list).toContainElement(row);
    expect(within(row).getByText("30 min")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Drag Buy groceries onto the calendar" }));
    expect(within(row).getByRole("button", { name: "Schedule" })).toBeInTheDocument();
  });

  it("says so when everything has a time", () => {
    renderToday(empty());
    expect(screen.getByText("Everything has a time.")).toBeInTheDocument();
  });

  it("Schedule takes the row's slot, and the row leaves the list", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const actions = fakeActions();
    renderToday(empty(), [], TASKS, actions);
    await user.click(within(rowOf("Buy groceries")).getByRole("button", { name: "Schedule" }));
    expect(actions.schedule).toHaveBeenCalledWith({ taskId: tid(1), start: THU_9AM });
    expect(screen.queryByRole("button", { name: "Buy groceries" })).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Scheduled: Buy groceries, Thu 9am");
  });

  it("a Canvas row with a block ahead reads Working on it, without Schedule or grip", () => {
    renderToday(empty(), [psetDue], TASKS);
    const row = rowOf("Systems problem set");
    expect(within(row).getByText("Working on it Thu 3pm")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Schedule" })).toBeNull();
    expect(within(row).queryByRole("img")).toBeNull();
  });

  it("a missed Canvas row reads Was planned and schedules again over its old block", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const actions = fakeActions();
    renderToday(empty(), [quizDue], TASKS, actions);
    const row = rowOf("Algorithms reading quiz");
    expect(within(row).getByText("Was planned Tue 3pm")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Schedule" }));
    expect(actions.schedule).toHaveBeenCalledWith({ taskId: tid(3), start: THU_11AM });
    // Pending, the row already reads as scheduled.
    expect(within(rowOf("Algorithms reading quiz")).getByText("Working on it Thu 11am"));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Scheduled: Algorithms reading quiz, Thu 11am",
    );
  });

  it("checking a Canvas row off sets it done and takes it off the list", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const actions = fakeActions();
    renderToday(empty(), [psetDue], TASKS, actions);
    await user.click(screen.getByRole("button", { name: "Done: Systems problem set" }));
    expect(actions.setTaskDone).toHaveBeenCalledWith({ taskId: tid(2), done: true });
    expect(screen.queryByRole("button", { name: "Systems problem set" })).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Done: Systems problem set");
  });

  it("clicking a Canvas row opens its task card", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderToday(empty(), [psetDue], TASKS);
    await user.click(within(rowOf("Systems problem set")).getByText("Working on it Thu 3pm"));
    const card = screen.getByRole("dialog", { name: "Edit task" });
    expect(within(card).getByText("Systems problem set")).toBeInTheDocument();
    // The area the Due row resolved (its calendar's default here), not the task's own null.
    expect(within(card).getByLabelText("Area")).toHaveValue(SCHOOL);
  });
});
