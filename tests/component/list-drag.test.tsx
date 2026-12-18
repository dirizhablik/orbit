import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { WeekView } from "@/components/calendar/week-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import { addDays, type CalendarItem } from "@/modules/events/domain";
import {
  TaskIdSchema,
  type EventId,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { makeTask } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday
const MONDAY = "2026-12-07" as LocalDate;
const EV = "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as EventId;
const tid = (n: number) => TaskIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const groceries = makeTask({ id: tid(1), title: "Buy groceries", estimateMinutes: 30 });
const essay = makeTask({ id: tid(2), title: "Write essay", estimateMinutes: null });
// Missed: its block last Tuesday ended while it was still open.
const call = makeTask({
  id: tid(3),
  title: "Call mom",
  estimateMinutes: 45,
  block: {
    eventId: EV,
    start: "2026-12-01T20:00:00Z" as Instant,
    end: "2026-12-01T21:00:00Z" as Instant,
  },
});

function fakeActions() {
  return {
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    undo: vi.fn(),
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(),
    deleteTask: vi.fn(),
    undoTask: vi.fn(),
    schedule: vi.fn(async () => ({
      ok: true as const,
      savedAt: 1,
      id: EV as never,
      undo: { kind: "delete" as const, eventId: EV },
    })),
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

const common = {
  today: DATE,
  now: Date.parse("2026-12-08T13:00:00Z"), // Tue 8am
  areas: [],
  asOf: 0,
  zone: NY,
  timeFormat: "12h",
  windowNotes: { before: null, after: null },
} as const;
const list = (needsTime: Task[]) => ({ needsTime, slots: {}, canvas: [], asOf: 0 });

/** Today from 8am, 1 px a minute: the column spans y 0 to 960 and the pointer is in it at x < 300. */
function renderToday(tasks: Task[], date = DATE, slots: Record<string, Instant> = {}) {
  const actions = fakeActions();
  render(
    <EditorProvider actions={actions}>
      <TodayView
        date={date}
        day={{ date, allDay: [], timed: [] as CalendarItem[], due: [] }}
        dueDays={[]}
        showDue={false}
        tasks={{ ...list(tasks), slots }}
        {...common}
      />
    </EditorProvider>,
  );
  const scroller = screen.getByRole("region", { name: "Timeline" });
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 2000 }),
  );
  const column = scroller.lastElementChild!;
  vi.spyOn(column, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 960 }),
  );
  pointerOver(() => column);
  return actions;
}

/** `document.elementFromPoint` finds `target()` left of x 300, nothing right of it. */
function pointerOver(target: () => Element) {
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: (x: number) => (x < 300 ? target() : null),
  });
}

const row = (title: string) => screen.getByRole("button", { name: title }).closest("li")!;
const ghost = () => document.querySelector("[data-drag-ghost]");
const down = (on: Element, pointerType = "mouse") =>
  fireEvent.pointerDown(on, { pointerId: 1, pointerType, button: 0, clientX: 500, clientY: 50 });
const move = (y: number, x = 50) =>
  fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: x, clientY: y });
const up = (y: number, x = 50) =>
  fireEvent.pointerUp(window, { pointerId: 1, clientX: x, clientY: y });
const settle = () => act(() => new Promise((resolve) => setImmediate(resolve)));
/** y on Today's column for a minute of the day. */
const yAt = (minute: number) => minute - 480;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
});

describe("Drag from Today's list", () => {
  it("a drop at 10:20 schedules at 10:15, the ghost showing the task's length", async () => {
    const actions = renderToday([groceries]);
    down(row("Buy groceries"));
    move(yAt(620));
    expect(ghost()).toHaveTextContent("Buy groceries10:15am to 10:45am");
    expect(ghost()).toHaveStyle({ top: "135px", height: "30px" });
    up(yAt(620));
    expect(ghost()).toBeNull();
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(1),
      start: "2026-12-08T15:15:00Z",
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Scheduled: Buy groceries, Today 10:15am");
  });

  it("a press on the check circle or Schedule that moves doesn't drag; one on the title does", () => {
    const actions = renderToday([groceries], DATE, { [tid(1)]: "2026-12-10T14:00:00Z" as Instant });
    for (const name of ["Done: Buy groceries", "Schedule"]) {
      down(within(row("Buy groceries")).getByRole("button", { name }));
      move(yAt(620));
      expect(ghost()).toBeNull();
      up(yAt(620));
    }
    expect(actions.schedule).not.toHaveBeenCalled();
    down(screen.getByRole("button", { name: "Buy groceries" }));
    move(yAt(620));
    expect(ghost()).not.toBeNull();
  });

  it("a missed task's drop moves its old block", () => {
    const actions = renderToday([call]);
    down(row("Call mom"));
    move(yAt(600));
    up(yAt(600));
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(3),
      start: "2026-12-08T15:00:00Z",
    });
  });

  it("a 1-hour task dropped at 11:30pm runs past midnight: nothing is scheduled", async () => {
    const actions = renderToday([essay]);
    down(row("Write essay"));
    move(yAt(1410));
    up(yAt(1410));
    expect(actions.schedule).not.toHaveBeenCalled();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("That runs past midnight.");
    expect(within(screen.getByRole("status")).queryByRole("button")).toBeNull(); // no Undo
  });

  it("one ending at midnight fits", () => {
    const actions = renderToday([essay]);
    down(row("Write essay"));
    move(yAt(1380));
    up(yAt(1380));
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(2),
      start: "2026-12-09T04:00:00Z",
    });
  });

  it("Escape cancels: the ghost goes and the release schedules nothing", () => {
    const actions = renderToday([groceries]);
    down(row("Buy groceries"));
    move(yAt(620));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(ghost()).toBeNull();
    up(yAt(620));
    expect(actions.schedule).not.toHaveBeenCalled();
  });

  it("a drop outside the timeline cancels", () => {
    const actions = renderToday([groceries]);
    down(row("Buy groceries"));
    move(yAt(620));
    move(yAt(620), 400);
    expect(ghost()).toBeNull();
    up(yAt(620), 400);
    expect(actions.schedule).not.toHaveBeenCalled();
  });

  it("touch: a hold then a drag schedules too", () => {
    const actions = renderToday([groceries]);
    down(row("Buy groceries"), "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: yAt(720) });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: yAt(720) });
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(1),
      start: "2026-12-08T17:00:00Z",
    });
  });

  it("a row below the timeline doesn't scroll it until the pointer is over the column", () => {
    renderToday([groceries]);
    const scroller = screen.getByRole("region", { name: "Timeline" });
    // A 400 px tall scroller; the row sits below it, as on a phone or low in the side column.
    vi.mocked(scroller.getBoundingClientRect).mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 400 }),
    );
    scroller.scrollTop = 0;
    down(row("Buy groceries"));
    move(420, 500); // started, below the scroller and over no column
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(scroller.scrollTop).toBe(0);
    move(390); // over the column, near the bottom edge: now it scrolls
    act(() => {
      vi.advanceTimersByTime(16);
    });
    expect(scroller.scrollTop).toBeGreaterThan(0);
  });

  it("on fall-back day, 10:15am is after the repeated hour (EST)", () => {
    const actions = renderToday([groceries], "2026-11-01" as LocalDate);
    down(row("Buy groceries"));
    move(yAt(615));
    up(yAt(615));
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(1),
      start: "2026-11-01T15:15:00Z",
    });
  });
});

describe("Drag from Week's tray", () => {
  it("drops a chip on Wednesday at the snapped time", () => {
    const actions = fakeActions();
    render(
      <EditorProvider actions={actions}>
        <WeekView
          start={MONDAY}
          days={Array.from({ length: 7 }, (_, i) => ({
            date: addDays(MONDAY, i),
            allDay: [],
            timed: [],
            due: [],
          }))}
          tasks={{ needsTime: [groceries], asOf: 0 }}
          {...common}
        />
      </EditorProvider>,
    );
    vi.spyOn(
      screen.getByRole("region", { name: "Week timeline" }),
      "getBoundingClientRect",
    ).mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 700, height: 2000 }));
    const wednesday = screen.getByRole("group", { name: "Wednesday, Dec 9" });
    pointerOver(() => wednesday);
    const y = (620 - 480) * 0.6; // 10:20am
    down(screen.getByRole("button", { name: "Buy groceries, 30 min" }));
    move(y);
    expect(within(wednesday).getByText("10:15am to 10:45am")).toBeInTheDocument();
    up(y);
    expect(actions.schedule).toHaveBeenCalledWith({
      taskId: tid(1),
      start: "2026-12-09T15:15:00Z",
    });
  });

  it("the tray above the grid doesn't scroll it up until the pointer is over a day", () => {
    render(
      <EditorProvider actions={fakeActions()}>
        <WeekView
          start={MONDAY}
          days={Array.from({ length: 7 }, (_, i) => ({
            date: addDays(MONDAY, i),
            allDay: [],
            timed: [],
            due: [],
          }))}
          tasks={{ needsTime: [groceries], asOf: 0 }}
          {...common}
        />
      </EditorProvider>,
    );
    const scroller = screen.getByRole("region", { name: "Week timeline" });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 700, height: 400 }),
    );
    scroller.scrollTop = 200;
    pointerOver(() => screen.getByRole("group", { name: "Wednesday, Dec 9" }));
    down(screen.getByRole("button", { name: "Buy groceries, 30 min" }));
    move(-20, 500); // in the tray, above the grid
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(scroller.scrollTop).toBe(200);
  });
});
