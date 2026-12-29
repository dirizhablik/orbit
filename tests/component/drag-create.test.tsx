import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { WeekView } from "@/components/calendar/week-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import { addDays, type CalendarDay, type CalendarItem } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday
const MONDAY = "2026-12-07" as LocalDate;
const ID_1 = "11111111-1111-4111-8111-111111111111";
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Lecture" } } as const;

const timed = (start: string, end: string) =>
  ({ kind: "timed", start: start as Instant, end: end as Instant }) as const;

const lecture: CalendarItem = {
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z"), // 9–10am New York
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: ID_1 as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaId: null,
  areaGuess: null,
  overdue: false,
  task: null,
};

function fakeActions() {
  return {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: ID_1 as never,
      undo: { kind: "delete" as const, eventId: ID_1 as never },
    })),
    update: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    delete: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    undo: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    // Unused here: these views save no tasks.
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(),
    deleteTask: vi.fn(),
    undoTask: vi.fn(),
    schedule: vi.fn(),
    addFromBar: vi.fn(),
    previewAdd: vi.fn(),
    skipMeal: vi.fn(),
    eatMeal: vi.fn(),
    moveMeal: vi.fn(),
    resetMeal: vi.fn(),
    undoMeal: vi.fn(),
    moveSleep: vi.fn(),
    resetSleep: vi.fn(),
    undoSleep: vi.fn(),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
}

const view = { today: DATE, now: Date.parse("2026-12-08T13:00:00Z"), areas: [], asOf: 0, zone: NY };
const common = {
  ...view,
  timeFormat: "12h",
  windowNotes: { before: null, after: null },
  tasks: { needsTime: [], slots: {}, canvas: [], asOf: 0 },
} as const;

function renderToday(items: CalendarItem[] = []) {
  const actions = fakeActions();
  const day: CalendarDay = { date: DATE, allDay: [], timed: items, due: [] };
  render(
    <EditorProvider actions={actions}>
      <TodayView date={DATE} day={day} dueDays={[]} showDue={false} {...common} />
    </EditorProvider>,
  );
  return { actions };
}

function renderWeek() {
  const actions = fakeActions();
  const days: CalendarDay[] = Array.from({ length: 7 }, (_, i) => ({
    date: addDays(MONDAY, i),
    allDay: [],
    timed: [],
    due: [],
  }));
  render(
    <EditorProvider actions={actions}>
      <WeekView start={MONDAY} days={days} {...common} />
    </EditorProvider>,
  );
  return { actions };
}

/** Today's hours: 1 px a minute from midnight, its top at y = 0 in jsdom. */
const timeline = () => screen.getByRole("region", { name: "Timeline" }).lastElementChild!;
const card = () => screen.getByRole("dialog");
const ghost = () => document.querySelector("[data-drag-ghost]");

const down = (on: Element, y: number, pointerType = "mouse") =>
  fireEvent.pointerDown(on, { pointerId: 1, pointerType, button: 0, clientX: 50, clientY: y });
const move = (y: number) =>
  fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 50, clientY: y });
/** Releases and sends the click the browser would send on the same element. */
const up = (on: Element, y: number) => {
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: y });
  fireEvent.click(on, { clientX: 50, clientY: y });
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Drag on empty time (mouse)", () => {
  it("2pm to 3:15pm: the ghost shows the range, the card opens for it, Escape creates it", () => {
    const { actions } = renderToday();
    down(timeline(), 840);
    move(880);
    expect(ghost()).toHaveTextContent("2pm to 2:45pm");
    move(915);
    expect(ghost()).toHaveTextContent("2pm to 3:15pm");
    expect(screen.queryByRole("dialog")).toBeNull();
    up(timeline(), 915);

    expect(ghost()).toBeNull();
    const title = within(card()).getByLabelText("Title");
    expect(title).toHaveFocus();
    expect(within(card()).getByLabelText("Starts")).toHaveValue("2026-12-08");
    expect(within(card()).getByLabelText("Start time")).toHaveValue("14:00");
    expect(within(card()).getByLabelText("Ends")).toHaveValue("2026-12-08");
    expect(within(card()).getByLabelText("End time")).toHaveValue("15:15");

    fireEvent.change(title, { target: { value: "Gym" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(actions.create).toHaveBeenCalledTimes(1);
    expect(actions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Gym",
        timing: timed("2026-12-08T19:00:00Z", "2026-12-08T20:15:00Z"),
      }),
    );
  });

  it("dragging up from 3:15pm to 2pm gives the same range", () => {
    renderToday();
    down(timeline(), 915);
    move(840);
    expect(ghost()).toHaveTextContent("2pm to 3:15pm");
    up(timeline(), 840);
    expect(within(card()).getByLabelText("Start time")).toHaveValue("14:00");
    expect(within(card()).getByLabelText("End time")).toHaveValue("15:15");
  });

  it("a 2 px drag is a click: a 1-hour event at the half hour", () => {
    renderToday();
    down(timeline(), 647); // 10:47
    move(649);
    expect(ghost()).toBeNull();
    up(timeline(), 649);
    expect(within(card()).getByLabelText("Start time")).toHaveValue("10:30");
    expect(within(card()).getByLabelText("End time")).toHaveValue("11:30");
  });

  it("Escape during the drag leaves no ghost and no card", () => {
    const { actions } = renderToday();
    down(timeline(), 840);
    move(915);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(ghost()).toBeNull();
    up(timeline(), 915);
    expect(ghost()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(actions.create).not.toHaveBeenCalled();
  });

  it("a drag start closes the open card without focusing its block, which could scroll the view", () => {
    renderToday([lecture]);
    const lectureBlock = screen.getByRole("button", { name: /^Lecture,/ });
    fireEvent.click(lectureBlock);
    within(card()).getByLabelText("Title").focus();
    down(timeline(), 840);
    move(915);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(lectureBlock).not.toHaveFocus();
  });

  it("a drag start saves the open editor first", () => {
    const { actions } = renderToday([lecture]);
    fireEvent.click(screen.getByRole("button", { name: /^Lecture,/ }));
    fireEvent.change(within(card()).getByLabelText("Title"), {
      target: { value: "Lecture notes" },
    });
    fireEvent.click(within(card()).getByRole("button", { name: "Open details" }));
    const panel = screen.getByRole("region", { name: "Event details" });
    expect(within(panel).getByLabelText("Title")).toHaveValue("Lecture notes");

    down(timeline(), 840);
    move(915);
    expect(screen.queryByRole("region", { name: "Event details" })).toBeNull();
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { title: "Lecture notes" },
    });
    up(timeline(), 915);
    expect(within(card()).getByLabelText("Start time")).toHaveValue("14:00");
  });

  it("on Week (0.6 px a minute) the same drag in Thursday's column creates on Thursday", () => {
    renderWeek();
    const thursday = screen.getByRole("group", { name: "Thursday, Dec 10" });
    down(thursday, 840 * 0.6);
    move(915 * 0.6);
    expect(within(thursday).getByText("2pm to 3:15pm")).toBeInTheDocument();
    up(thursday, 915 * 0.6);
    expect(within(card()).getByLabelText("Starts")).toHaveValue("2026-12-10");
    expect(within(card()).getByLabelText("Start time")).toHaveValue("14:00");
    expect(within(card()).getByLabelText("End time")).toHaveValue("15:15");
  });
});

describe("A card that asks", () => {
  it("a changed occurrence's card asks when a create-drag starts: nothing is created", async () => {
    const weekly: CalendarItem = {
      ...lecture,
      key: `event:${ID_1}:2026-12-08T14:00:00Z`,
      ref: {
        kind: "occurrence",
        seriesId: ID_1 as never,
        originalStart: "2026-12-08T14:00:00Z" as Instant,
      },
      repeat: "Weekly on Tuesday",
    };
    const { actions } = renderToday([weekly]);
    const hours = timeline(); // aria-hidden once the dialog is up
    const lectureBlock = screen.getByRole("button", { name: /^Lecture,/ });
    fireEvent.click(lectureBlock);
    fireEvent.change(within(card()).getByLabelText("Title"), { target: { value: "Seminar" } });

    down(hours, 840);
    move(915);
    expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
    expect(ghost()).toBeNull();
    up(hours, 915);
    await act(async () => {});
    expect(actions.create).not.toHaveBeenCalled();
    expect(actions.update).not.toHaveBeenCalled();
    // The card waits for the answer (aria-hidden behind the modal dialog).
    const waiting = screen.getByRole("dialog", { hidden: true });
    expect(within(waiting).getByLabelText("Title")).toHaveValue("Seminar");
  });
});

describe("Touch on empty time", () => {
  it("a quick tap with no editor open opens nothing", () => {
    renderToday();
    down(timeline(), 647, "touch");
    vi.advanceTimersByTime(100);
    up(timeline(), 647);
    vi.advanceTimersByTime(1000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-draft-block]")).toBeNull();
  });

  it("a quick tap with a card open closes and saves it, and makes nothing new", () => {
    const { actions } = renderToday([lecture]);
    fireEvent.click(screen.getByRole("button", { name: /^Lecture,/ }));
    fireEvent.change(within(card()).getByLabelText("Title"), {
      target: { value: "Lecture notes" },
    });
    down(timeline(), 880, "touch");
    vi.advanceTimersByTime(100);
    up(timeline(), 880);
    vi.advanceTimersByTime(1000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.create).not.toHaveBeenCalled();
  });

  it("a 500 ms hold at 10:47 shows 10:30–11:30 and, released, opens a card for exactly that", () => {
    renderToday();
    down(timeline(), 647, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    // The lift shows what a release keeps, not a 15-minute range from the press point.
    expect(ghost()).toHaveTextContent("10:30am to 11:30am");
    up(timeline(), 647);
    expect(ghost()).toBeNull();
    expect(within(card()).getByLabelText("Start time")).toHaveValue("10:30");
    expect(within(card()).getByLabelText("End time")).toHaveValue("11:30");
  });
});
