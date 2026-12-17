process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import { addDays, type CalendarItem } from "@/modules/events/domain";
import {
  DEFAULT_ROUTINE,
  type BasicOverride,
  type BasicsContext,
  type Place,
  type PlaceWalk,
} from "@/modules/basics/domain";
import type { Instant, LocalDate, PlaceId, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // EST: New York = UTC-5
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const ID_3 = "33333333-3333-4333-8333-333333333333";
const HOME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as PlaceId;
const HALL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as PlaceId;
const LIBRARY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as PlaceId;
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Class" } } as const;

/** New York wall time on DATE as an instant ("12:30" -> 17:30Z). */
const ny = (hm: string, date: string = DATE) => {
  const [h, m] = hm.split(":").map(Number);
  const utc = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8), h! + 5, m);
  return new Date(utc).toISOString() as Instant;
};

const event = (
  id: string,
  title: string,
  start: string,
  end: string,
  location: string | null = null,
): CalendarItem => ({
  key: `event:${id}`,
  kind: "event",
  title,
  timing: { kind: "timed", start: ny(start), end: ny(end) },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location,
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: id as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  alsoLifeAreaId: null,
  areaGuess: null,
  overdue: false,
  task: null,
});

const place = (id: PlaceId, name: string, isHome = false): Place => ({
  id,
  name,
  key: name.toLowerCase(),
  isHome,
  address: isHome ? "1 Main St" : null,
  lat: null,
  lng: null,
  geocoded: false,
  source: isHome ? "you" : "seen",
});

const ctx = (over: Partial<BasicsContext> = {}): BasicsContext => ({
  routine: DEFAULT_ROUTINE,
  places: [],
  walks: [],
  overrides: [],
  sleepOverrides: [],
  ...over,
});

const mealUndo = (meal: string) => ({ date: DATE, meal, previous: null });

function fakeActions() {
  const change = (input: unknown) =>
    Promise.resolve({
      ok: true as const,
      savedAt: 0,
      undo: mealUndo((input as { meal: string }).meal) as never,
    });
  return {
    create: vi.fn(),
    update: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    delete: vi.fn(),
    undo: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(),
    deleteTask: vi.fn(),
    undoTask: vi.fn(),
    schedule: vi.fn(),
    addFromBar: vi.fn(),
    previewAdd: vi.fn(),
    skipMeal: vi.fn(change),
    eatMeal: vi.fn(change),
    moveMeal: vi.fn(change),
    resetMeal: vi.fn(change),
    undoMeal: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
}

/** Today at `now` (a New York wall time), 1 px a minute; the scroller spans y 0 to 2000. */
function renderToday(items: CalendarItem[], basics = ctx(), now = "08:00", date: LocalDate = DATE) {
  const actions = fakeActions();
  const tree = (timed: CalendarItem[]) => (
    <EditorProvider actions={actions}>
      <TodayView
        date={date}
        today={date}
        now={Date.parse(ny(now, date))}
        day={{ date, allDay: [], timed, due: [] }}
        nextDay={{ date: addDays(date, 1), allDay: [], timed: [], due: [] }}
        dueDays={[]}
        showDue={false}
        tasks={{ needsTime: [], slots: {}, canvas: [], asOf: 0 }}
        areas={[]}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
        basics={basics}
      />
    </EditorProvider>
  );
  const view = render(tree(items));
  const scroller = screen.getByRole("region", { name: "Timeline" });
  scroller.scrollTop = 0;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 2000 }),
  );
  vi.spyOn(scroller.lastElementChild!, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 0, y: -scroller.scrollTop, width: 300, height: 960 }),
  );
  return { actions, ...view };
}

const meal = (name: string) =>
  document.querySelector<HTMLElement>(`[data-basic="${DATE}:${name}"]`);
const mealButton = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name},`) });
const block = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`) });
/** Top in px from the timeline's first hour. */
const top = (el: HTMLElement | null) => el?.style.top;

const down = (on: Element, y: number) =>
  fireEvent.pointerDown(on, {
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    clientX: 50,
    clientY: y,
  });
const move = (y: number) =>
  fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 50, clientY: y });
const up = (on: Element, y: number) => {
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: y });
  fireEvent.click(on, { clientX: 50, clientY: y });
};
const settle = () => act(() => new Promise((resolve) => setImmediate(resolve)));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Meals on Today", () => {
  it("with no events draws Breakfast, Lunch and Dinner at their minutes, and a faint wind-down", () => {
    renderToday([]);
    // The timeline starts at 8am: breakfast 8:30 is 30 px down.
    expect(top(meal("breakfast"))).toBe("30px");
    expect(top(meal("lunch"))).toBe("270px");
    expect(top(meal("dinner"))).toBe("630px");
    expect(meal("breakfast")).toHaveTextContent("Breakfast");
    expect(meal("lunch")).toHaveTextContent("Lunch");
    expect(meal("dinner")).toHaveTextContent("Dinner");
    const wind = meal("wind");
    expect(wind).toHaveClass("pointer-events-none");
    expect(wind).toHaveAttribute("aria-hidden", "true");
    expect(top(wind)).toBe("900px"); // 11pm to midnight
  });

  it("Review Focus 1: on the spring-forward day, browser in Tokyo and profile in New York, lunch sits at 12:30pm New York time", () => {
    // process.env.TZ is Asia/Tokyo for this file (first line), set before any Date use.
    const sunday = "2026-03-08" as LocalDate; // New York springs forward at 2am
    renderToday([], ctx(), "08:00", sunday);
    const lunch = document.querySelector<HTMLElement>(`[data-basic="${sunday}:lunch"]`);
    expect(top(lunch)).toBe("270px"); // 12:30pm on a timeline from 8am
    expect(within(lunch!).getByRole("button")).toHaveAccessibleName("Lunch, 12:30pm, until 1pm");
  });

  it("starts the timeline at the earliest basic: breakfast at 7am", () => {
    renderToday(
      [],
      ctx({
        routine: {
          ...DEFAULT_ROUTINE,
          up: 420,
          meals: { ...DEFAULT_ROUTINE.meals, breakfast: 420 },
        },
      }),
    );
    expect(top(meal("breakfast"))).toBe("0px"); // the first hour is 7am
  });

  it("a class over 12:30 moves lunch to the next free spot, labelled Moved from 12:30pm", () => {
    renderToday([event(ID_1, "Class", "12:00", "13:30")]);
    expect(top(meal("lunch"))).toBe("330px"); // 1:30pm
    expect(meal("lunch")).toHaveTextContent("Moved from 12:30pm");
    expect(meal("dinner")).not.toHaveTextContent("Moved from");
  });

  it("a pending drag of the class off 12:30 puts lunch back at 12:30 before the server answers; a failure, once dismissed, restores the server day's lunch", async () => {
    const { actions } = renderToday([event(ID_1, "Class", "12:00", "13:30")]);
    const sent = deferred<never>();
    actions.update.mockReturnValueOnce(sent.promise);
    down(block("Class"), 250); // 12:10
    move(70); // 3 hours up: 9am
    up(block("Class"), 70);
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(top(meal("lunch"))).toBe("270px");
    expect(meal("lunch")).not.toHaveTextContent("Moved from");

    // Review Focus 3: the drag fails. While it waits for Retry the class is still drawn at 9am,
    // and lunch with it; Dismiss drops the drag, and lunch returns to where the server's day puts it.
    await act(async () => sent.reject(new Error("offline")));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save");
    expect(top(meal("lunch"))).toBe("270px");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(top(meal("lunch"))).toBe("330px");
    expect(meal("lunch")).toHaveTextContent("Moved from 12:30pm");
  });

  it("a missing meal draws no block", () => {
    renderToday([event(ID_1, "Exam", "11:00", "15:30")]);
    expect(meal("lunch")).toBeNull();
    expect(meal("breakfast")).not.toBeNull();
  });

  it("a free event under lunch stays tappable: lunch draws narrow on the right, the event opens", () => {
    renderToday([{ ...event(ID_1, "Office hours", "12:30", "13:00"), busy: false }]);
    expect(top(meal("lunch"))).toBe("270px"); // free time: lunch stays at 12:30
    expect(meal("lunch")).toHaveClass("left-1/2");
    expect(meal("lunch")).not.toHaveClass("inset-x-0");
    expect(meal("dinner")).toHaveClass("inset-x-0"); // nothing under dinner: full width
    fireEvent.click(block("Office hours"));
    expect(within(screen.getByRole("dialog")).getByLabelText("Title")).toHaveValue("Office hours");
  });

  it("a late dinner reads Late dinner, after Rehearsal", () => {
    renderToday([event(ID_1, "Rehearsal", "17:00", "21:00")]);
    expect(meal("dinner")).toHaveTextContent("Late dinner, after Rehearsal");
    expect(top(meal("dinner"))).toBe("780px"); // 9pm
  });
});

describe("Leave times", () => {
  const places = [
    place(HOME, "Home", true),
    place(HALL, "Richards Hall"),
    place(LIBRARY, "Snell Library"),
  ];
  const walks: PlaceWalk[] = [{ a: HALL, b: LIBRARY, minutes: 10, source: "you" }];
  const day = [
    event(ID_1, "Algebra", "09:00", "10:00", "Richards Hall, Room 210"),
    event(ID_2, "Study group", "10:00", "11:00", "Snell Library"),
    event(ID_3, "Lab", "12:00", "13:00", "Richards Hall"),
  ];

  it("the block after a walk shows when to leave: an estimate, a tight one, and a known walk", () => {
    renderToday(day, ctx({ places, walks }));
    expect(block("Algebra")).toHaveTextContent("Leave 8:45am, about 15 min");
    expect(block("Study group")).toHaveTextContent("Leave 9:50am, you'd be late");
    expect(block("Lab")).toHaveTextContent("Leave 11:50am, 10 min walk");
  });

  it("a leave note goes once its walk has started by the live clock, not the server's render time", () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setSystemTime(Date.parse(ny("08:50"))); // the browser's clock, past the 8:45 walk
    renderToday(day, ctx({ places, walks }), "08:00"); // rendered on the server at 8:00
    expect(block("Algebra")).toHaveTextContent("Leave 8:45am"); // first render matches the server
    act(() => {
      vi.advanceTimersByTime(0); // the live clock takes over
    });
    expect(block("Algebra")).not.toHaveTextContent("Leave");
    expect(block("Study group")).toHaveTextContent("Leave 9:50am"); // not started yet
  });

  it("the Now strip shows Leave at 9:50am before that walk", () => {
    renderToday(day, ctx({ places, walks }), "09:30");
    expect(screen.getByText(/Leave at 9:50am/)).toBeInTheDocument();
  });
});

describe("The meal card", () => {
  it("tapping Lunch opens the card; Skipped saves through the editor with a Lunch skipped toast and Undo", async () => {
    const { actions } = renderToday([]);
    fireEvent.click(mealButton("Lunch"));
    const card = screen.getByRole("dialog", { name: "Lunch" });
    expect(within(card).getByRole("button", { name: "Ate it" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Back to Orbit's time" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Skipped" }));
    expect(actions.skipMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Struck through at once.
    expect(meal("lunch")?.querySelector(".line-through")).toHaveTextContent("Lunch");
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch skipped");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(actions.undoMeal).toHaveBeenCalledWith(mealUndo("lunch"));
  });

  it("a pinned meal's card shows Back to Orbit's time", async () => {
    const pinned: BasicOverride = { date: DATE, meal: "lunch", skipped: false, movedMinute: 795 };
    const { actions } = renderToday([], ctx({ overrides: [pinned] }));
    expect(top(meal("lunch"))).toBe("315px");
    fireEvent.click(mealButton("Lunch"));
    fireEvent.click(screen.getByRole("button", { name: "Back to Orbit's time" }));
    expect(actions.resetMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch" });
    expect(top(meal("lunch"))).toBe("270px");
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch back to Orbit's time");
  });

  it("Ate it saves with a Lunch eaten toast", async () => {
    const skipped: BasicOverride = { date: DATE, meal: "lunch", skipped: true, movedMinute: null };
    const { actions } = renderToday([], ctx({ overrides: [skipped] }));
    expect(meal("lunch")?.querySelector(".line-through")).not.toBeNull();
    fireEvent.click(mealButton("Lunch"));
    fireEvent.click(screen.getByRole("button", { name: "Ate it" }));
    expect(actions.eatMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch" });
    expect(meal("lunch")?.querySelector(".line-through")).toBeNull();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch eaten");
  });

  it("Ate it on a moved, skipped lunch keeps it at the time the student gave it", () => {
    const both: BasicOverride = { date: DATE, meal: "lunch", skipped: true, movedMinute: 795 };
    renderToday([], ctx({ overrides: [both] }));
    fireEvent.click(mealButton("Lunch"));
    fireEvent.click(screen.getByRole("button", { name: "Ate it" }));
    expect(meal("lunch")?.querySelector(".line-through")).toBeNull();
    expect(top(meal("lunch"))).toBe("315px"); // still 1:15pm
  });

  it("a basic has no resize handle, no delete and no event card", () => {
    renderToday([]);
    expect(meal("lunch")?.querySelector("[data-resize-handle]")).toBeNull();
    fireEvent.click(mealButton("Lunch"));
    expect(screen.queryByRole("dialog", { name: "Edit event" })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
  });
});

describe("Dragging a meal", () => {
  it("dragging Lunch to 1:15pm moves it at once and saves with Lunch moved to 1:15pm", async () => {
    const { actions } = renderToday([]);
    down(mealButton("Lunch"), 280); // 12:40
    move(325); // 45 minutes down
    expect(document.querySelector("[data-drag-ghost]")).toHaveTextContent("1:15pm to 1:45pm");
    up(mealButton("Lunch"), 325);
    expect(actions.moveMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch", minute: 795 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(top(meal("lunch"))).toBe("315px");
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch moved to 1:15pm");
  });

  it("a meal move that fails puts the meal back where the server has it", async () => {
    const { actions } = renderToday([]);
    actions.moveMeal.mockRejectedValueOnce(new Error("offline"));
    down(mealButton("Lunch"), 280);
    move(325);
    up(mealButton("Lunch"), 325);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save");
    expect(top(meal("lunch"))).toBe("270px");
  });
});
