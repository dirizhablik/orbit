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
import type { TimeFormat } from "@/components/calendar/format";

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

const sleepUndo = (night: LocalDate) => ({ night, previous: null });
const sleepChange = (input: unknown) =>
  Promise.resolve({
    ok: true as const,
    savedAt: 0,
    undo: sleepUndo((input as { night: LocalDate }).night),
  });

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
    moveSleep: vi.fn(sleepChange),
    resetSleep: vi.fn(sleepChange),
    undoSleep: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
}

/**
 * Today at `now` (a New York wall time), 1 px a minute; the scroller spans y 0 to 2000. `prev` is
 * the day before's timed items.
 */
function renderToday(
  items: CalendarItem[],
  basics = ctx(),
  now = "08:00",
  date: LocalDate = DATE,
  {
    prev = [],
    timeFormat = "12h",
    today = date,
  }: { prev?: CalendarItem[]; timeFormat?: TimeFormat; today?: LocalDate } = {},
) {
  const actions = fakeActions();
  const tree = (timed: CalendarItem[]) => (
    <EditorProvider actions={actions}>
      <TodayView
        date={date}
        today={today}
        now={Date.parse(ny(now, date))}
        day={{ date, allDay: [], timed, due: [] }}
        prevDay={{ date: addDays(date, -1), allDay: [], timed: prev, due: [] }}
        nextDay={{ date: addDays(date, 1), allDay: [], timed: [], due: [] }}
        dueDays={[]}
        showDue={false}
        tasks={{ needsTime: [], slots: {}, canvas: [], asOf: 0 }}
        areas={[]}
        asOf={0}
        zone={NY}
        timeFormat={timeFormat}
        windowNotes={{ before: null, after: null }}
        basics={basics}
      />
    </EditorProvider>
  );
  const view = render(tree(items));
  const scroller = screen.getByRole("region", { name: "Timeline" });
  const opened = scroller.scrollTop;
  scroller.scrollTop = 0;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 2000 }),
  );
  vi.spyOn(scroller.lastElementChild!, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 0, y: -scroller.scrollTop, width: 300, height: 960 }),
  );
  return { actions, opened, ...view };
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
    // The timeline is the whole day from midnight, 1 px a minute: breakfast 8:30 is 510 px down.
    expect(top(meal("breakfast"))).toBe("510px");
    expect(top(meal("lunch"))).toBe("750px");
    expect(top(meal("dinner"))).toBe("1110px");
    expect(meal("breakfast")).toHaveTextContent("Breakfast");
    expect(meal("lunch")).toHaveTextContent("Lunch");
    expect(meal("dinner")).toHaveTextContent("Dinner");
    const wind = meal("wind");
    expect(wind).toHaveClass("pointer-events-none");
    expect(wind).toHaveAttribute("aria-hidden", "true");
    expect(top(wind)).toBe("1380px"); // 11pm to midnight
  });

  it("Review Focus 1: on the spring-forward day, browser in Tokyo and profile in New York, lunch sits at 12:30pm New York time", () => {
    // process.env.TZ is Asia/Tokyo for this file (first line), set before any Date use.
    const sunday = "2026-03-08" as LocalDate; // New York springs forward at 2am
    renderToday([], ctx(), "08:00", sunday);
    const lunch = document.querySelector<HTMLElement>(`[data-basic="${sunday}:lunch"]`);
    expect(top(lunch)).toBe("750px"); // 12:30pm
    expect(within(lunch!).getByRole("button")).toHaveAccessibleName("Lunch, 12:30pm, until 1pm");
  });

  it("a day that isn't today opens at the earliest basic: the last hour of sleep before a 7am wake", () => {
    const { opened } = renderToday(
      [],
      ctx({
        routine: {
          ...DEFAULT_ROUTINE,
          up: 420,
          meals: { ...DEFAULT_ROUTINE.meals, breakfast: 420 },
        },
      }),
      "08:00",
      DATE,
      { today: addDays(DATE, -1) },
    );
    expect(opened).toBe(360 - 60); // 6am, an hour of margin above
    expect(top(meal("breakfast"))).toBe("420px"); // 7am
  });

  it("bed at 00:30: 16h free, not counting sleep, and a day that isn't today opens at waking", () => {
    const late = ctx({ routine: { ...DEFAULT_ROUTINE, bed: 30, up: 510 } });
    const { opened } = renderToday([], late, "08:00", DATE, { today: addDays(DATE, -1) });
    expect(screen.getByText("16h free")).toBeInTheDocument();
    expect(opened).toBe(420 - 60); // 7am, the hour before waking at 8:30, less the margin
  });

  it("a class over 12:30 moves lunch to the next free spot, labelled Moved from 12:30pm", () => {
    renderToday([event(ID_1, "Class", "12:00", "13:30")]);
    expect(top(meal("lunch"))).toBe("810px"); // 1:30pm
    expect(meal("lunch")).toHaveTextContent("Moved from 12:30pm");
    expect(meal("dinner")).not.toHaveTextContent("Moved from");
  });

  it("a pending drag of the class off 12:30 puts lunch back at 12:30 before the server answers; a failure, once dismissed, restores the server day's lunch", async () => {
    const { actions } = renderToday([event(ID_1, "Class", "12:00", "13:30")]);
    const sent = deferred<never>();
    actions.update.mockReturnValueOnce(sent.promise);
    down(block("Class"), 310); // 12:10
    move(130); // 3 hours up: 9am
    up(block("Class"), 130);
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(top(meal("lunch"))).toBe("750px");
    expect(meal("lunch")).not.toHaveTextContent("Moved from");

    // Review Focus 3: the drag fails. While it waits for Retry the class is still drawn at 9am,
    // and lunch with it; Dismiss drops the drag, and lunch returns to where the server's day puts it.
    await act(async () => sent.reject(new Error("offline")));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save");
    expect(top(meal("lunch"))).toBe("750px");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(top(meal("lunch"))).toBe("810px");
    expect(meal("lunch")).toHaveTextContent("Moved from 12:30pm");
  });

  it("a missing meal draws no block", () => {
    renderToday([event(ID_1, "Exam", "11:00", "15:30")]);
    expect(meal("lunch")).toBeNull();
    expect(meal("breakfast")).not.toBeNull();
  });

  it("a free event under lunch stays tappable: lunch draws narrow on the right, the event opens", () => {
    renderToday([{ ...event(ID_1, "Office hours", "12:30", "13:00"), busy: false }]);
    expect(top(meal("lunch"))).toBe("750px"); // free time: lunch stays at 12:30
    expect(meal("lunch")).toHaveClass("left-1/2");
    expect(meal("lunch")).not.toHaveClass("inset-x-0");
    expect(meal("dinner")).toHaveClass("inset-x-0"); // nothing under dinner: full width
    fireEvent.click(block("Office hours"));
    expect(within(screen.getByRole("dialog")).getByLabelText("Title")).toHaveValue("Office hours");
  });

  it("a late dinner reads Late dinner, after Rehearsal", () => {
    renderToday([event(ID_1, "Rehearsal", "17:00", "21:00")]);
    expect(meal("dinner")).toHaveTextContent("Late dinner, after Rehearsal");
    expect(top(meal("dinner"))).toBe("1260px"); // 9pm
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
    expect(top(meal("lunch"))).toBe("795px");
    fireEvent.click(mealButton("Lunch"));
    fireEvent.click(screen.getByRole("button", { name: "Back to Orbit's time" }));
    expect(actions.resetMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch" });
    expect(top(meal("lunch"))).toBe("750px");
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
    expect(top(meal("lunch"))).toBe("795px"); // still 1:15pm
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
    down(mealButton("Lunch"), 340); // 12:40
    move(385); // 45 minutes down
    expect(document.querySelector("[data-drag-ghost]")).toHaveTextContent("1:15pm to 1:45pm");
    up(mealButton("Lunch"), 385);
    expect(actions.moveMeal).toHaveBeenCalledWith({ date: DATE, meal: "lunch", minute: 795 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(top(meal("lunch"))).toBe("795px");
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch moved to 1:15pm");
  });

  it("a meal move that fails puts the meal back where the server has it", async () => {
    const { actions } = renderToday([]);
    actions.moveMeal.mockRejectedValueOnce(new Error("offline"));
    down(mealButton("Lunch"), 340);
    move(385);
    up(mealButton("Lunch"), 385);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save");
    expect(top(meal("lunch"))).toBe("750px");
  });
});

describe("Sleep on Today", () => {
  const YESTERDAY = addDays(DATE, -1);
  const night = (date: LocalDate) =>
    document.querySelector<HTMLElement>(`[data-basic="${date}:sleep"]`);
  const sleepButton = (name: string) => screen.getByRole("button", { name });
  /** Last night's party, 22:00 to 01:00 this morning, on the day before only. */
  const party: CalendarItem = {
    ...event(ID_2, "Party", "22:00", "23:00"),
    timing: { kind: "timed", start: ny("22:00", YESTERDAY), end: ny("01:00") },
  };
  const h24 = { timeFormat: "24h" as const };

  it("with the default routine draws last night from 00:00 and tonight's wind-down, but no sleep tonight", () => {
    renderToday([], ctx(), "08:00", DATE, h24);
    const button = sleepButton("Sleep, 00:00 to 08:00");
    // Quieter than any event: a muted fill, no border.
    expect(button).toHaveClass("bg-muted");
    expect(button.className).not.toMatch(/(^|\s)border(-|\s|$)/);
    // The timeline starts at midnight: the piece is 00:00 to 08:00.
    expect(top(night(YESTERDAY))).toBe("0px");
    expect(night(YESTERDAY)?.style.height).toBe("480px");
    expect(top(meal("breakfast"))).toBe("510px"); // 8:30
    expect(top(meal("wind"))).toBe("1380px"); // 23:00
    expect(night(DATE)).toBeNull(); // tonight's sleep starts at 00:00, on tomorrow
  });

  it("with bed at 23:00 draws tonight's first hour too", () => {
    renderToday([], ctx({ routine: { ...DEFAULT_ROUTINE, bed: 1380 } }), "08:00", DATE, h24);
    // Last night's piece and tonight's are both 23:00 to 08:00.
    expect(within(night(DATE)!).getByRole("button")).toHaveAccessibleName("Sleep, 23:00 to 08:00");
    expect(top(night(DATE))).toBe("1380px"); // 23:00
    expect(night(DATE)?.style.height).toBe("60px");
  });

  it("a party on the day before until 01:00 pushes last night: Sleep · after Party", () => {
    renderToday([], ctx(), "08:00", DATE, { ...h24, prev: [party] });
    expect(night(YESTERDAY)).toHaveTextContent("Sleep · after Party");
    expect(sleepButton("Sleep · after Party, 01:00 to 09:00")).toBeInTheDocument();
  });

  it("a party until 01:00 and a 06:30 class make a short night: Sleep · about 5h 30m", () => {
    renderToday([event(ID_1, "Class", "06:30", "08:00")], ctx(), "08:00", DATE, {
      ...h24,
      prev: [party],
    });
    expect(night(YESTERDAY)).toHaveTextContent("Sleep · about 5h 30m");
  });

  it("a night shift's morning is awake: the timeline starts at 00:00", () => {
    const shift = { ...DEFAULT_ROUTINE, up: 900, bed: 420 };
    renderToday([], ctx({ routine: shift }), "08:00", DATE, h24);
    // Sleep 07:00 to 15:00, on a timeline from 00:00.
    expect(sleepButton("Sleep, 07:00 to 15:00")).toBeInTheDocument();
    expect(top(night(YESTERDAY))).toBe("420px");
    expect(night(YESTERDAY)?.style.height).toBe("480px");
  });

  it("bed at 01:00: the morning is awake, so the timeline starts at 00:00 and shows the wind-down", () => {
    renderToday([], ctx({ routine: { ...DEFAULT_ROUTINE, bed: 60 } }), "08:00", DATE, h24);
    const wind = document.querySelector<HTMLElement>(`[data-basic="${YESTERDAY}:wind"]`);
    expect(top(wind)).toBe("0px"); // 00:00 to 01:00
    expect(wind?.style.height).toBe("60px");
    expect(top(night(YESTERDAY))).toBe("60px"); // 01:00
  });

  it("across the year end: a New Year's Eve party until 01:00 starts New Year's Day at 00:00", () => {
    const newYear = "2027-01-01" as LocalDate;
    const eve: CalendarItem = {
      ...party,
      timing: { kind: "timed", start: ny("22:00", "2026-12-31"), end: ny("01:00", newYear) },
    };
    renderToday([], ctx(), "08:00", newYear, { ...h24, prev: [eve] });
    expect(sleepButton("Sleep · after Party, 01:00 to 09:00")).toBeInTheDocument();
    const piece = document.querySelector<HTMLElement>(`[data-basic="2026-12-31:sleep"]`);
    expect(top(piece)).toBe("60px");
    expect(piece?.style.height).toBe("480px");
  });

  it("a short night across spring-forward reads the hours really slept: about 4h 30m", () => {
    // New York skips 02:00 to 03:00 on 2026-03-08: 01:00 to 06:30 is 4h 30m, not 5h 30m.
    const sunday = "2026-03-08" as LocalDate;
    const pinned = { night: addDays(sunday, -1), bed: 60, wake: 390 };
    renderToday([], ctx({ sleepOverrides: [pinned] }), "08:00", sunday, h24);
    expect(sleepButton("Sleep · about 4h 30m, 01:00 to 06:30")).toBeInTheDocument();
  });

  it("a short night across fall-back reads the hours really slept: about 6h 30m", () => {
    // New York repeats 01:00 to 02:00 on 2026-11-01: 00:30 to 06:00 is 6h 30m, not 5h 30m.
    const sunday = "2026-11-01" as LocalDate;
    const pinned = { night: addDays(sunday, -1), bed: 30, wake: 360 };
    renderToday([], ctx({ sleepOverrides: [pinned] }), "08:00", sunday, h24);
    expect(sleepButton("Sleep · about 6h 30m, 00:30 to 06:00")).toBeInTheDocument();
  });

  it("the card's Bed at 23:00 saves the night, moves the block at once, and Undo restores it", async () => {
    const { actions } = renderToday([], ctx(), "08:00", DATE, h24);
    // Saved after the days shown were read: the move stays drawn until Undo.
    actions.moveSleep.mockImplementationOnce(async (input) => ({
      ...(await sleepChange(input)),
      savedAt: 1,
    }));
    fireEvent.click(sleepButton("Sleep, 00:00 to 08:00"));
    const card = screen.getByRole("dialog", { name: "Sleep" });
    fireEvent.change(within(card).getByRole("combobox", { name: "Bed" }), {
      target: { value: "1380" },
    });
    expect(actions.moveSleep).toHaveBeenCalledWith({ night: YESTERDAY, bed: 1380, wake: 480 });
    expect(sleepButton("Sleep, 23:00 to 08:00")).toBeInTheDocument();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Bed moved to 23:00");
    expect(sleepButton("Sleep, 23:00 to 08:00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(actions.undoSleep).toHaveBeenCalledWith(sleepUndo(YESTERDAY));
    await settle();
    expect(sleepButton("Sleep, 00:00 to 08:00")).toBeInTheDocument();
  });

  it("pressing and clicking the card's Bed menu opens no new event: the card is not empty time", () => {
    renderToday([], ctx(), "08:00", DATE, h24);
    fireEvent.click(sleepButton("Sleep, 00:00 to 08:00"));
    const bed = within(screen.getByRole("dialog", { name: "Sleep" })).getByRole("combobox", {
      name: "Bed",
    });
    fireEvent.pointerDown(bed, { pointerId: 1, pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(bed);
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual([
      "Sleep",
    ]);
  });

  it("a night pushed off the 15-minute grid (party until 01:20) saves on the grid", () => {
    const late = { ...party, timing: { ...party.timing, end: ny("01:20") } } as CalendarItem;
    const { actions } = renderToday([], ctx(), "08:00", DATE, { ...h24, prev: [late] });
    fireEvent.click(sleepButton("Sleep · after Party, 01:20 to 09:20"));
    const card = screen.getByRole("dialog", { name: "Sleep" });
    expect(within(card).getByRole("combobox", { name: "Bed" })).toHaveValue("75"); // 01:15
    fireEvent.change(within(card).getByRole("combobox", { name: "Wake" }), {
      target: { value: "600" },
    });
    expect(actions.moveSleep).toHaveBeenCalledWith({ night: YESTERDAY, bed: 75, wake: 600 });
  });

  it("a failed save puts the night back and shows Couldn't save", async () => {
    const { actions } = renderToday([], ctx(), "08:00", DATE, h24);
    actions.moveSleep.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(sleepButton("Sleep, 00:00 to 08:00"));
    fireEvent.change(screen.getByRole("combobox", { name: "Wake" }), { target: { value: "540" } });
    expect(sleepButton("Sleep, 00:00 to 09:00")).toBeInTheDocument();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save");
    expect(sleepButton("Sleep, 00:00 to 08:00")).toBeInTheDocument();
  });

  it("a pinned night's card goes back to Orbit's time", async () => {
    const pinned = { night: YESTERDAY, bed: 60, wake: 540 };
    const { actions } = renderToday([], ctx({ sleepOverrides: [pinned] }), "08:00", DATE, h24);
    fireEvent.click(sleepButton("Sleep, 01:00 to 09:00"));
    fireEvent.click(screen.getByRole("button", { name: "Back to Orbit's time" }));
    expect(actions.resetSleep).toHaveBeenCalledWith({ night: YESTERDAY });
    expect(sleepButton("Sleep, 00:00 to 08:00")).toBeInTheDocument();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Sleep back to Orbit's time");
  });

  it("dragging the block an hour later moves the whole night, keeping its length", async () => {
    const { actions } = renderToday([], ctx(), "08:00", DATE, h24);
    const button = sleepButton("Sleep, 00:00 to 08:00");
    down(button, 30); // 07:30
    move(90); // an hour down
    up(button, 90);
    expect(actions.moveSleep).toHaveBeenCalledWith({ night: YESTERDAY, bed: 60, wake: 540 });
    expect(sleepButton("Sleep, 01:00 to 09:00")).toBeInTheDocument();
  });

  describe("dragging a night with bed at 23:00", () => {
    const late = () => ctx({ routine: { ...DEFAULT_ROUTINE, bed: 1380 } });
    // The timeline starts at 07:00, 1 px a minute: 23:15 is y 855.
    const piece = (date: LocalDate) => within(night(date)!).getByRole("button");

    it("the evening piece dragged 30 minutes up moves bed and wake 30 minutes earlier", () => {
      const { actions } = renderToday([], late(), "08:00", DATE, h24);
      down(piece(DATE), 855);
      move(825);
      up(piece(DATE), 825);
      expect(actions.moveSleep).toHaveBeenCalledWith({ night: DATE, bed: 1350, wake: 450 });
    });

    it("the evening piece drags later too, as far as 23:45 for bed, wake moving with it", () => {
      const { actions } = renderToday([], late(), "08:00", DATE, h24);
      down(piece(DATE), 855);
      move(1100);
      up(piece(DATE), 1100);
      expect(actions.moveSleep).toHaveBeenCalledWith({ night: DATE, bed: 1425, wake: 525 });
    });

    it("the morning piece drags the same night, keeping its length", () => {
      const { actions } = renderToday([], late(), "08:00", DATE, h24);
      down(piece(YESTERDAY), 30);
      move(60); // 30 minutes down
      up(piece(YESTERDAY), 60);
      expect(actions.moveSleep).toHaveBeenCalledWith({ night: YESTERDAY, bed: 1410, wake: 510 });
    });

    it("on the spring-forward night the drag keeps the wall-clock length", () => {
      const saturday = "2026-03-07" as LocalDate; // tonight crosses the skipped 02:00 hour
      const { actions } = renderToday([], late(), "08:00", saturday, h24);
      down(piece(saturday), 855);
      move(825);
      up(piece(saturday), 825);
      expect(actions.moveSleep).toHaveBeenCalledWith({ night: saturday, bed: 1350, wake: 450 });
    });
  });
});
