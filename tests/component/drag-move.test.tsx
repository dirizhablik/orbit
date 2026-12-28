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
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday
const MONDAY = "2026-12-07" as LocalDate;
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const ID_3 = "33333333-3333-4333-8333-333333333333";
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Gym" } } as const;

const timed = (start: string, end: string) =>
  ({ kind: "timed", start: start as Instant, end: end as Instant }) as const;

const event = (key: string, title: string, start: string, end: string): CalendarItem => ({
  key,
  kind: "event",
  title,
  timing: timed(start, end),
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: key.slice(6) as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaId: null,
  areaGuess: null,
  overdue: false,
  task: null,
});

// New York wall times: Gym 2–3pm, Databases 3–4pm on Tuesday Dec 8.
const gym = event(`event:${ID_1}`, "Gym", "2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z");
const databases = event(
  `event:${ID_2}`,
  "Databases",
  "2026-12-08T20:00:00Z",
  "2026-12-08T21:00:00Z",
);

function fakeActions() {
  return {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: ID_3 as never,
      undo: { kind: "delete" as const, eventId: ID_3 as never },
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

/** Today: 1 px a minute from 8am; the scroller spans y 0 to `height`, the hours scroll under it. */
function renderToday(
  items: CalendarItem[],
  date = DATE,
  height = 2000,
  tomorrow: CalendarItem[] = [],
) {
  const actions = fakeActions();
  const tree = (timed: CalendarItem[]) => (
    <EditorProvider actions={actions}>
      <TodayView
        date={date}
        day={{ date, allDay: [], timed, due: [] }}
        nextDay={{ date: addDays(date, 1), allDay: [], timed: tomorrow, due: [] }}
        dueDays={[]}
        showDue={false}
        {...common}
      />
    </EditorProvider>
  );
  const { rerender } = render(tree(items));
  const scroller = screen.getByRole("region", { name: "Timeline" });
  scroller.scrollTop = 0;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height }),
  );
  vi.spyOn(timeline(), "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 0, y: -scroller.scrollTop, width: 300, height: 960 }),
  );
  return { actions, rerender: (next: CalendarItem[]) => rerender(tree(next)) };
}

function renderWeek(items: CalendarItem[], on: LocalDate = DATE) {
  const actions = fakeActions();
  const tree = (timed: CalendarItem[], on: LocalDate) => (
    <EditorProvider actions={actions}>
      <WeekView
        start={MONDAY}
        days={Array.from({ length: 7 }, (_, i) => ({
          date: addDays(MONDAY, i),
          allDay: [],
          timed: addDays(MONDAY, i) === on ? timed : [],
          due: [],
        }))}
        {...common}
      />
    </EditorProvider>
  );
  const { rerender } = render(tree(items, on));
  const scroller = screen.getByRole("region", { name: "Week timeline" });
  scroller.scrollTop = 0;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 700, height: 2000 }),
  );
  return {
    actions,
    /** The server's days with `next` on `on`. */
    rerender: (next: CalendarItem[], on: LocalDate) => rerender(tree(next, on)),
  };
}

/** `e` as an occurrence of a weekly series. */
const occurrence = (e: CalendarItem): CalendarItem => {
  const start = (e.timing as { start: Instant }).start;
  return {
    ...e,
    key: `event:${ID_1}:${start}`,
    ref: { kind: "occurrence", seriesId: ID_1 as never, originalStart: start },
    repeat: "Weekly on Tuesday",
  };
};

const timeline = () => screen.getByRole("region", { name: "Timeline" }).lastElementChild!;
const block = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`) });
/** A block under the open scope dialog (aria-hidden by it). */
const under = (title: string) =>
  screen.getByRole("button", { name: new RegExp(`^${title},`), hidden: true });
const wrapper = (title: string) => block(title).closest("[data-flip-key]")!;
const handle = (title: string) => block(title).querySelector("[data-resize-handle]");
const ghost = () => document.querySelector("[data-drag-ghost]");

const down = (on: Element, y: number, pointerType = "mouse") =>
  fireEvent.pointerDown(on, { pointerId: 1, pointerType, button: 0, clientX: 50, clientY: y });
const move = (y: number, x = 50) =>
  fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: x, clientY: y });
/** Releases and sends the click the browser would send on the same element. */
const up = (on: Element, y: number, x = 50) => {
  fireEvent.pointerUp(window, { pointerId: 1, clientX: x, clientY: y });
  fireEvent.click(on, { clientX: x, clientY: y });
};
/** Lets the save settle so its toast shows. */
const settle = () => act(() => new Promise((resolve) => setImmediate(resolve)));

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

describe("Move on Today (mouse)", () => {
  it("an off-grid 10:20 event keeps its offset: a wiggle saves nothing, 15 minutes is 10:35", () => {
    const odd = event(`event:${ID_2}`, "Lab", "2026-12-08T15:20:00Z", "2026-12-08T16:00:00Z");
    const { actions } = renderToday([odd]);
    down(block("Lab"), 150); // 10:30, 10 minutes into the block
    move(157);
    expect(ghost()).toHaveTextContent("10:20am to 11am");
    up(block("Lab"), 157);
    expect(actions.update).not.toHaveBeenCalled();

    down(block("Lab"), 150);
    move(166);
    expect(ghost()).toHaveTextContent("10:35am to 11:15am");
  });

  it("drags Gym down 75 px to 3:15pm, keeping its hour", async () => {
    const { actions } = renderToday([gym]);
    down(block("Gym"), 370); // 10 minutes into the block
    move(400);
    expect(ghost()).toHaveTextContent("2:30pm to 3:30pm");
    expect(wrapper("Gym")).toHaveClass("opacity-40");
    move(445);
    expect(ghost()).toHaveTextContent("3:15pm to 4:15pm");
    up(block("Gym"), 445);

    expect(ghost()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-08T20:15:00Z", "2026-12-08T21:15:00Z") },
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Moved Gym to 3:15pm");
  });

  it("names the first busy event it lands on", async () => {
    const { actions } = renderToday([gym, databases]);
    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-08T20:15:00Z", "2026-12-08T21:15:00Z") },
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Moved Gym to 3:15pm. It overlaps Databases.",
    );
  });

  it("names an event tomorrow that a move past midnight lands on", async () => {
    const night = event(
      `event:${ID_2}`,
      "Night shift",
      "2026-12-09T05:00:00Z",
      "2026-12-09T06:00:00Z",
    );
    const { actions } = renderToday([gym], DATE, 2000, [night]);
    down(block("Gym"), 370);
    move(940); // 11:30pm
    up(block("Gym"), 940);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-09T04:30:00Z", "2026-12-09T05:30:00Z") },
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("It overlaps Night shift.");
  });

  it("a mouse drag doesn't open the card; a click still does", () => {
    renderToday([gym]);
    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    expect(screen.queryByRole("dialog")).toBeNull();

    down(block("Gym"), 400);
    up(block("Gym"), 400);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a drop at the same snapped time sends nothing", () => {
    const { actions } = renderToday([gym]);
    down(block("Gym"), 370);
    move(376);
    expect(ghost()).toHaveTextContent("2pm to 3pm");
    up(block("Gym"), 376);
    expect(ghost()).toBeNull();
    expect(wrapper("Gym")).not.toHaveClass("opacity-40");
    expect(actions.update).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape during a move puts the block back and saves nothing", () => {
    const { actions } = renderToday([gym]);
    down(block("Gym"), 370);
    move(445);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(ghost()).toBeNull();
    expect(wrapper("Gym")).not.toHaveClass("opacity-40");
    up(block("Gym"), 445);
    expect(actions.update).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(block("Gym")).toHaveAccessibleName(/2pm to 3pm/);
  });

  it("after auto-scroll with no pointer move, the drop saves what the label showed", () => {
    const { actions } = renderToday([gym], DATE, 400);
    down(block("Gym"), 370);
    move(392); // 8 px from the scroller's bottom: it scrolls 10 px a frame
    expect(ghost()).toHaveTextContent("2:15pm to 3:15pm");
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(ghost()).toHaveTextContent("2:45pm to 3:45pm");
    up(block("Gym"), 392);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-08T19:45:00Z", "2026-12-08T20:45:00Z") },
    });
  });
});

describe("A card that asks", () => {
  it("a changed occurrence's card asks when a drag starts: the drag doesn't start, nothing moves or saves", async () => {
    const start = "2026-12-08T15:00:00Z";
    const standup: CalendarItem = {
      ...event(`event:${ID_3}:${start}`, "Standup", start, "2026-12-08T15:30:00Z"), // 10–10:30am
      ref: { kind: "occurrence", seriesId: ID_3 as never, originalStart: start as Instant },
      repeat: "Weekly on Tuesday",
    };
    const { actions } = renderToday([standup, gym]);
    const gymBlock = block("Gym"); // aria-hidden once the dialog is up
    down(block("Standup"), 130);
    up(block("Standup"), 130);
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Title"), {
      target: { value: "Sync" },
    });

    down(gymBlock, 370);
    move(445);
    expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
    expect(ghost()).toBeNull();
    expect(gymBlock.closest("[data-flip-key]")).not.toHaveClass("opacity-40");
    up(gymBlock, 445);
    await settle();
    expect(actions.update).not.toHaveBeenCalled();

    // The answer saves the card's change only; the move is for the user to repeat.
    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: standup.ref,
      patch: { title: "Sync" },
      scope: "this",
    });
  });
});

describe("Repeating events ask", () => {
  it("dropping an occurrence asks; the block stays at its new place until a choice", async () => {
    const weekly = occurrence(gym);
    const { actions } = renderToday([weekly, databases]);
    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
    expect(actions.update).not.toHaveBeenCalled();
    expect(under("Gym")).toHaveAccessibleName(/3:15pm to 4:15pm/);

    // While it asks, another drag doesn't start.
    down(under("Databases"), 490);
    move(540);
    expect(ghost()).toBeNull();
    up(under("Databases"), 540);
    await settle();
    expect(actions.update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: weekly.ref,
      patch: { timing: timed("2026-12-08T20:15:00Z", "2026-12-08T21:15:00Z") },
      scope: "this",
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Moved Gym to 3:15pm. It overlaps Databases.",
    );
  });

  it("Cancel slides the block back and sends nothing; a later drag of it saves", async () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const weekly = occurrence(gym);
    const { actions } = renderToday([weekly]);
    layOutByStyle();
    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    expect(animate).toHaveBeenCalledTimes(1); // from the ghost to its held place
    animate.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(block("Gym")).toHaveAccessibleName(/2pm to 3pm/);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![0][0].transform).toBe("translate(0px, 75px)");
    await settle();
    expect(actions.update).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    down(block("Gym"), 370);
    move(400);
    up(block("Gym"), 400);
    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: weekly.ref,
      patch: { timing: timed("2026-12-08T19:30:00Z", "2026-12-08T20:30:00Z") },
      scope: "this",
    });
  });

  it("resizing an occurrence asks; This and following sends scope following", async () => {
    const weekly = occurrence(databases);
    const { actions } = renderToday([weekly]);
    const edge = handle("Databases")!;
    down(edge, 478);
    move(508);
    up(edge, 508);
    expect(actions.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "This and following events" }));
    expect(actions.update).toHaveBeenCalledWith({
      target: weekly.ref,
      patch: { timing: timed("2026-12-08T20:00:00Z", "2026-12-08T21:30:00Z") },
      scope: "following",
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "This and following Databases events now end at 4:30pm",
    );
  });

  it("a choice leaves focus alone: it doesn't jump to the last card's opener", () => {
    renderToday([occurrence(gym), databases]);
    down(block("Databases"), 490);
    up(block("Databases"), 490);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(block("Databases")).toHaveFocus(); // the card's close returns focus to its opener
    (document.activeElement as HTMLElement).blur();

    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    expect(block("Databases")).not.toHaveFocus();
  });
});

describe("Server days during a drag", () => {
  it("the drop saves against the latest ref: an occurrence that became an exception mid-drag", () => {
    const ref = {
      kind: "occurrence",
      seriesId: ID_1,
      originalStart: "2026-12-08T19:00:00Z",
    } as const;
    const { actions, rerender } = renderToday([{ ...gym, ref: ref as never }]);
    down(block("Gym"), 370);
    move(445);
    const exception = { ...gym, ref: { kind: "event", id: ID_2 as never } as const };
    rerender([exception]);
    up(block("Gym"), 445);
    expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({ target: exception.ref }));
  });
});

describe("Resize on Today", () => {
  it("drags Databases' bottom edge down 30 px: only the end changes", async () => {
    const { actions } = renderToday([databases]);
    const edge = handle("Databases")!;
    down(edge, 478);
    move(508);
    expect(ghost()).toHaveTextContent("3pm to 4:30pm");
    up(edge, 508);
    expect(actions.update).toHaveBeenCalledWith({
      target: databases.ref,
      patch: { timing: timed("2026-12-08T20:00:00Z", "2026-12-08T21:30:00Z") },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Databases now ends at 4:30pm");
  });

  it("dragging the edge up past the start stops at 15 minutes", () => {
    const { actions } = renderToday([databases]);
    const edge = handle("Databases")!;
    down(edge, 478);
    move(300);
    expect(ghost()).toHaveTextContent("3pm to 3:15pm");
    up(edge, 300);
    expect(actions.update).toHaveBeenCalledWith({
      target: databases.ref,
      patch: { timing: timed("2026-12-08T20:00:00Z", "2026-12-08T20:15:00Z") },
    });
  });
});

describe("What can be dragged", () => {
  // 10pm Tuesday to 1am Wednesday, New York.
  const late = event(`event:${ID_3}`, "Late", "2026-12-09T03:00:00Z", "2026-12-09T06:00:00Z");

  // On Wednesday the timeline starts at midnight (Late's segment): 1 px a minute from 12am.
  it("an overnight event: the next day's segment resizes, and moves the whole event", async () => {
    const { actions } = renderToday([late], "2026-12-09" as LocalDate);
    expect(handle("Late")).not.toBeNull();
    down(block("Late"), 50);
    move(20);
    expect(ghost()).toHaveTextContent("9:30pm to 12:30am");
    up(block("Late"), 20);
    expect(actions.update).toHaveBeenCalledWith({
      target: late.ref,
      patch: { timing: timed("2026-12-09T02:30:00Z", "2026-12-09T05:30:00Z") },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Moved Late to 9:30pm");
  });

  it("an overnight event: moved later from its next day, it can start on that day", () => {
    const { actions } = renderToday([late], "2026-12-09" as LocalDate);
    down(block("Late"), 20);
    move(200); // 3 hours later: 1am to 4am Wednesday
    up(block("Late"), 200);
    expect(actions.update).toHaveBeenCalledWith({
      target: late.ref,
      patch: { timing: timed("2026-12-09T06:00:00Z", "2026-12-09T09:00:00Z") },
    });
  });

  it("an overnight event: moved up from its next day, 15 minutes of it stay on that day", () => {
    const { actions } = renderToday([late], "2026-12-09" as LocalDate);
    down(block("Late"), 50);
    move(-900);
    expect(ghost()).toHaveTextContent("9:15pm to 12:15am");
    up(block("Late"), -900);
    expect(actions.update).toHaveBeenCalledWith({
      target: late.ref,
      patch: { timing: timed("2026-12-09T02:15:00Z", "2026-12-09T05:15:00Z") },
    });
  });

  it("an overnight event: its first day has no handle", () => {
    renderToday([late]);
    expect(handle("Late")).toBeNull();
  });

  it("a pending create has no handle and a press-drag does nothing", () => {
    const { actions } = renderToday([]);
    actions.create.mockReturnValue(new Promise(() => {}));
    down(timeline(), 360);
    move(420);
    up(timeline(), 420);
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Title"), {
      target: { value: "Run" },
    });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(actions.create).toHaveBeenCalledTimes(1);

    expect(handle("Run")).toBeNull();
    down(block("Run"), 370);
    move(445);
    expect(ghost()).toBeNull();
    up(block("Run"), 445);
    expect(actions.update).not.toHaveBeenCalled();
    expect(actions.create).toHaveBeenCalledTimes(1);
  });
});

describe("Move on Week", () => {
  function pointAt(column: string) {
    const target = screen.getByRole("group", { name: column });
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => target,
    });
    return target;
  }

  it("drags Gym from Tuesday to Thursday at the same height", async () => {
    const { actions } = renderWeek([gym]);
    const y = 360 * 0.6 + 6; // 10 minutes into the block
    down(block("Gym"), y);
    const thursday = pointAt("Thursday, Dec 10");
    move(y, 400);
    expect(within(thursday).getByText("2pm to 3pm")).toBeInTheDocument();
    up(block("Gym"), y, 400);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-10T19:00:00Z", "2026-12-10T20:00:00Z") },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Moved Gym to Thu 2pm");
  });

  it("an overnight event's morning, dragged to the next column, moves the whole event a day", () => {
    // 10pm Tuesday to 1am Wednesday, shown here by its Wednesday segment (the week starts at 12am).
    const late = event(`event:${ID_3}`, "Late", "2026-12-09T03:00:00Z", "2026-12-09T06:00:00Z");
    const { actions } = renderWeek([late], "2026-12-09" as LocalDate);
    const y = 30 * 0.6; // 12:30am
    down(block("Late"), y);
    pointAt("Thursday, Dec 10");
    move(y, 500);
    up(block("Late"), y, 500);
    expect(actions.update).toHaveBeenCalledWith({
      target: late.ref,
      patch: { timing: timed("2026-12-10T03:00:00Z", "2026-12-10T06:00:00Z") },
    });
  });

  it("server days that move Gym mid-drag keep its new block dimmed; the drop undims it", () => {
    const { rerender } = renderWeek([gym]);
    const y = 360 * 0.6 + 6;
    down(block("Gym"), y);
    pointAt("Thursday, Dec 10");
    move(y, 400);
    expect(wrapper("Gym")).toHaveClass("opacity-40");
    // Another device moved Gym to Wednesday: a new block in another column.
    const wednesday = { ...gym, timing: timed("2026-12-09T19:00:00Z", "2026-12-09T20:00:00Z") };
    rerender([wednesday], "2026-12-09" as LocalDate);
    expect(wrapper("Gym")).toHaveClass("opacity-40");
    up(block("Gym"), y, 400);
    expect(wrapper("Gym")).not.toHaveClass("opacity-40");
  });

  it("All events sends scope all and the toast Moved all Gym events to Thu 2pm", async () => {
    const weekly = occurrence(gym);
    const { actions } = renderWeek([weekly]);
    const y = 360 * 0.6 + 6;
    down(block("Gym"), y);
    const thursday = pointAt("Thursday, Dec 10");
    move(y, 400);
    // The held save draws Gym in Thursday's column at once: the browser's click goes there.
    up(thursday, y, 400);
    expect(actions.update).not.toHaveBeenCalled(); // a repeating event asks the scope first
    fireEvent.click(screen.getByRole("button", { name: "All events" }));
    expect(actions.update).toHaveBeenCalledWith({
      target: weekly.ref, // the occurrence, not the series
      patch: { timing: timed("2026-12-10T19:00:00Z", "2026-12-10T20:00:00Z") },
      scope: "all",
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Moved all Gym events to Thu 2pm");
  });
});

describe("Touch", () => {
  /** Gym's block spans y 360 to 420 on Today. */
  const placeGym = () =>
    vi
      .spyOn(block("Gym"), "getBoundingClientRect")
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: 360, width: 300, height: 60 }));

  it("a hold lifts Gym with its label at once; a move and a drop save", () => {
    const { actions } = renderToday([gym]);
    placeGym();
    down(block("Gym"), 370, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(ghost()).toHaveTextContent("2pm to 3pm");
    expect(wrapper("Gym")).toHaveClass("opacity-40");
    move(445);
    expect(ghost()).toHaveTextContent("3:15pm to 4:15pm");
    up(block("Gym"), 445);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-08T20:15:00Z", "2026-12-08T21:15:00Z") },
    });
  });

  it("on a 14 px block, a hold at its middle moves it", () => {
    const short = event(`event:${ID_3}`, "Call", "2026-12-08T19:00:00Z", "2026-12-08T19:15:00Z");
    const { actions } = renderWeek([short]);
    vi.spyOn(block("Call"), "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 216, width: 90, height: 14 }),
    );
    down(block("Call"), 223, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    move(259); // 60 minutes down at 0.6 px a minute
    expect(ghost()).toHaveTextContent("3pm to 3:15pm");
    up(block("Call"), 259);
    expect(actions.update).toHaveBeenCalledWith({
      target: short.ref,
      patch: { timing: timed("2026-12-08T20:00:00Z", "2026-12-08T20:15:00Z") },
    });
  });

  it("a hold released without moving opens nothing and saves nothing", () => {
    const { actions } = renderToday([gym]);
    placeGym();
    down(block("Gym"), 370, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    up(block("Gym"), 370);
    vi.advanceTimersByTime(1000);
    expect(ghost()).toBeNull();
    expect(wrapper("Gym")).not.toHaveClass("opacity-40");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("on a 60 px block, a hold 8 px above the bottom resizes", () => {
    const { actions } = renderToday([gym]);
    placeGym();
    down(block("Gym"), 412, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    move(450); // 38 px down: the end moves 38 minutes, snapped to 45
    expect(ghost()).toHaveTextContent("2pm to 3:45pm");
    up(block("Gym"), 450);
    expect(actions.update).toHaveBeenCalledWith({
      target: gym.ref,
      patch: { timing: timed("2026-12-08T19:00:00Z", "2026-12-08T20:45:00Z") },
    });
  });
});

/** Blocks and the ghost sit at their style's top and height inside the timeline (y 0). */
function layOutByStyle() {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const el = this as HTMLElement;
    if (!el.matches("[data-flip-key], [data-drag-ghost]")) return original.call(this);
    return DOMRect.fromRect({
      x: 0,
      y: parseFloat(el.style.top),
      width: 300,
      height: parseFloat(el.style.height),
    });
  });
}

describe("Scroll after a drop", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "Date",
      ],
    });
    vi.setSystemTime(new Date("2026-12-08T13:00:00Z")); // 8am in New York
  });

  it("Today: moving the first block keeps the scroll; another date still scrolls", () => {
    const actions = fakeActions();
    const today = (date: LocalDate, items: CalendarItem[]) => (
      <EditorProvider actions={actions}>
        <TodayView
          date={date}
          day={{ date, allDay: [], timed: items, due: [] }}
          dueDays={[]}
          showDue={false}
          {...common}
        />
      </EditorProvider>
    );
    const { rerender } = render(today(DATE, [gym]));
    const scroller = screen.getByRole("region", { name: "Timeline" });
    scroller.scrollTop = 123;
    // The column's top is 123 px above the scroller's; Gym's top (2pm) is at y 717.
    vi.spyOn(timeline(), "getBoundingClientRect").mockImplementation(() =>
      DOMRect.fromRect({ x: 0, y: -scroller.scrollTop, width: 300, height: 1440 }),
    );
    down(block("Gym"), 727);
    move(802);
    up(block("Gym"), 802);
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(scroller.scrollTop).toBe(123);

    const next = "2026-12-09" as LocalDate;
    rerender(
      today(next, [event(`event:${ID_3}`, "Run", "2026-12-09T19:00:00Z", "2026-12-09T20:00:00Z")]),
    );
    expect(scroller.scrollTop).toBe(840 - 60); // 2pm, 60 px below the top
  });

  it("Today: a block moved earlier in the morning keeps the view still, and only it slides", () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const actions = fakeActions();
    const today = (items: CalendarItem[]) => (
      <EditorProvider actions={actions}>
        <TodayView
          date={DATE}
          day={{ date: DATE, allDay: [], timed: items, due: [] }}
          dueDays={[]}
          showDue={false}
          {...common}
        />
      </EditorProvider>
    );
    layOutByStyle();
    const { rerender } = render(today([gym, databases]));
    const scroller = screen.getByRole("region", { name: "Timeline" });
    scroller.scrollTop = 300;
    // The server's days after Gym moved to 6am: the whole day is drawn, so nothing above it moves.
    const early = { ...gym, timing: timed("2026-12-08T11:00:00Z", "2026-12-08T12:00:00Z") };
    rerender(today([early, databases]));
    expect(scroller.scrollTop).toBe(300);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(wrapper("Gym"));
  });

  it("Week: moving the first block keeps the scroll; another week still scrolls", () => {
    const actions = fakeActions();
    const week = (start: LocalDate, items: CalendarItem[]) => (
      <EditorProvider actions={actions}>
        <WeekView
          start={start}
          days={Array.from({ length: 7 }, (_, i) => ({
            date: addDays(start, i),
            allDay: [],
            timed: i === 1 ? items : [],
            due: [],
          }))}
          {...common}
        />
      </EditorProvider>
    );
    const { rerender } = render(week(MONDAY, [gym]));
    const scroller = screen.getByRole("region", { name: "Week timeline" });
    scroller.scrollTop = 123;
    down(block("Gym"), 850 * 0.6); // 2:10pm
    move(910 * 0.6); // an hour later on Tuesday
    up(block("Gym"), 910 * 0.6);
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(scroller.scrollTop).toBe(123);

    const next = "2026-12-14" as LocalDate;
    rerender(
      week(next, [event(`event:${ID_3}`, "Run", "2026-12-15T19:00:00Z", "2026-12-15T20:00:00Z")]),
    );
    expect(scroller.scrollTop).toBe(840 * 0.6 - 40); // 2pm at 0.6 px a minute, 40 px below the top
  });
});

describe("FLIP after a drop", () => {
  it("the dropped block starts from where the ghost was", () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const { actions } = renderToday([gym]);
    layOutByStyle();
    down(block("Gym"), 370);
    move(445);
    up(block("Gym"), 445);
    expect(actions.update).toHaveBeenCalledTimes(1);
    // The ghost was 60 px tall at the drop spot; the block lands 2 px shorter, in the same place.
    // Had the old layout been used, it would slide up from 75 px below.
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(wrapper("Gym"));
    const [frames] = animate.mock.calls[0]!;
    expect(frames[0]).toEqual({ transform: "translate(0px, 0px)", width: "300px", height: "60px" });
    expect(frames[1]).toEqual({ transform: "none", width: "300px", height: "58px" });
  });

  it("a same-time drop leaves no stale rect for a later move", () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const { rerender } = renderToday([gym]);
    layOutByStyle();
    rerender([gym]); // measures Gym at its place
    animate.mockClear();
    down(block("Gym"), 370);
    move(376);
    up(block("Gym"), 376);
    expect(animate).not.toHaveBeenCalled();
    const later = event(gym.key, "Gym", "2026-12-08T20:00:00Z", "2026-12-08T21:00:00Z");
    rerender([later]);
    // From its previous layout (an hour earlier, 60 px up), not from the ghost.
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![0][0].transform).toBe("translate(0px, -60px)");
  });
});
