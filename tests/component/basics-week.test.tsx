process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/week",
  useSearchParams: () => new URLSearchParams(),
}));

import { WeekView } from "@/components/calendar/week-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import { addDays, type CalendarItem } from "@/modules/events/domain";
import { DEFAULT_ROUTINE, type BasicsContext } from "@/modules/basics/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const MONDAY = "2026-12-07" as LocalDate; // EST: New York = UTC-5
const TUESDAY = "2026-12-08" as LocalDate;
const ID_1 = "11111111-1111-4111-8111-111111111111";
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Class" } } as const;
const PX = 0.6; // the week's pixels per minute

const ny = (hm: string, date: string) => {
  const [h, m] = hm.split(":").map(Number);
  const utc = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8), h! + 5, m);
  return new Date(utc).toISOString() as Instant;
};

const event = (title: string, start: string, end: string, date: LocalDate): CalendarItem => ({
  key: `event:${ID_1}`,
  kind: "event",
  title,
  timing: { kind: "timed", start: ny(start, date), end: ny(end, date) },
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
});

const ctx: BasicsContext = {
  routine: DEFAULT_ROUTINE,
  places: [],
  walks: [],
  overrides: [],
  sleepOverrides: [],
};

function fakeActions() {
  const change = (input: unknown) =>
    Promise.resolve({
      ok: true as const,
      savedAt: 0,
      undo: { date: MONDAY, meal: (input as { meal: string }).meal, previous: null } as never,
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
    moveSleep: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      undo: { night: MONDAY, previous: null },
    })),
    resetSleep: vi.fn(),
    undoSleep: vi.fn(),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
}

/** The week from MONDAY; `around` adds the day either side, as the Week page loads them. */
function renderWeek(
  on: Partial<Record<LocalDate, CalendarItem[]>> = {},
  around = false,
  start = MONDAY,
) {
  const actions = fakeActions();
  render(
    <EditorProvider actions={actions}>
      <WeekView
        start={start}
        today={start}
        now={Date.parse(ny("07:00", start))}
        days={Array.from({ length: around ? 9 : 7 }, (_, i) => {
          const date = addDays(start, around ? i - 1 : i);
          return { date, allDay: [], timed: on[date] ?? [], due: [] };
        })}
        tasks={{ needsTime: [], asOf: 0 }}
        areas={[]}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
        basics={ctx}
      />
    </EditorProvider>,
  );
  const scroller = screen.getByRole("region", { name: "Week timeline" });
  scroller.scrollTop = 0;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 700, height: 2000 }),
  );
  return actions;
}

const basic = (date: LocalDate, name: string) =>
  document.querySelector<HTMLElement>(`[data-basic="${date}:${name}"]`);
const mealButton = (date: LocalDate, name: string) =>
  within(basic(date, name)!).getByRole("button");
const down = (on: Element, y: number) =>
  fireEvent.pointerDown(on, {
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    clientX: 50,
    clientY: y,
  });
const move = (y: number, x = 50) =>
  fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: x, clientY: y });
const up = (on: Element, y: number, x = 50) => {
  fireEvent.pointerUp(window, { pointerId: 1, clientX: x, clientY: y });
  fireEvent.click(on, { clientX: x, clientY: y });
};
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

describe("Meals on Week", () => {
  it("draws three meals in every day's column, with no walks and no wind-down", () => {
    renderWeek();
    for (let i = 0; i < 7; i++) {
      const date = addDays(MONDAY, i);
      const column = screen.getAllByRole("group")[i]!;
      for (const name of ["breakfast", "lunch", "dinner"])
        expect(
          within(column).getByText(name[0]!.toUpperCase() + name.slice(1)),
        ).toBeInTheDocument();
      expect(basic(date, "lunch")).not.toBeNull();
    }
    expect(basic(MONDAY, "wind")).toBeNull();
    // The week is drawn from midnight: lunch 12:30 is 750 minutes down.
    expect(basic(MONDAY, "lunch")?.style.top).toBe(`${750 * PX}px`);
    expect(basic(MONDAY, "lunch")).toHaveAttribute("data-flip-key");
  });

  it("a class over lunch on Monday moves Monday's lunch only", () => {
    renderWeek({ [MONDAY]: [event("Class", "12:00", "13:30", MONDAY)] });
    expect(basic(MONDAY, "lunch")?.style.top).toBe(`${810 * PX}px`); // 1:30pm
    expect(basic(TUESDAY, "lunch")?.style.top).toBe(`${750 * PX}px`);
  });

  it("a free event under Monday's lunch draws that lunch narrow on the right", () => {
    renderWeek({ [MONDAY]: [{ ...event("Office hours", "12:30", "13:00", MONDAY), busy: false }] });
    expect(basic(MONDAY, "lunch")).toHaveClass("left-1/2");
    expect(basic(TUESDAY, "lunch")).toHaveClass("inset-x-0");
  });

  it("a pending drag of the class from Monday to Tuesday re-plans both days' lunch", () => {
    renderWeek({ [MONDAY]: [event("Class", "12:00", "13:30", MONDAY)] });
    const y = 720 * PX + 6; // 12:10
    const block = screen.getByRole("button", { name: /^Class,/ });
    down(block, y);
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => screen.getByRole("group", { name: "Tuesday, Dec 8" }),
    });
    move(y, 400);
    up(block, y, 400);
    // Monday's lunch is back at 12:30; Tuesday's moved to 1:30pm.
    expect(basic(MONDAY, "lunch")?.style.top).toBe(`${750 * PX}px`);
    expect(basic(TUESDAY, "lunch")?.style.top).toBe(`${810 * PX}px`);
  });

  it("dragging Tuesday's lunch within its column saves a move for Tuesday", async () => {
    const actions = renderWeek();
    const lunch = mealButton(TUESDAY, "lunch");
    const y = 765 * PX; // 12:45, inside lunch
    down(lunch, y);
    move(y + 45 * PX, 400); // the pointer wanders right: it stays in the column
    up(lunch, y + 45 * PX, 400);
    expect(actions.moveMeal).toHaveBeenCalledWith({ date: TUESDAY, meal: "lunch", minute: 795 });
    expect(actions.update).not.toHaveBeenCalled();
    expect(basic(TUESDAY, "lunch")?.style.top).toBe(`${795 * PX}px`);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lunch moved to 1:15pm");
  });

  it("tapping a meal opens the meal card", () => {
    renderWeek();
    fireEvent.click(mealButton(TUESDAY, "dinner"));
    expect(screen.getByRole("dialog", { name: "Dinner" })).toBeInTheDocument();
  });
});

describe("Sleep on Week", () => {
  it("draws each morning's last hour of sleep, quiet and labelled Sleep", () => {
    renderWeek();
    const piece = basic(addDays(MONDAY, -1), "sleep"); // Sunday night, on Monday's column
    expect(piece?.style.top).toBe("0px");
    expect(within(piece!).getByRole("button")).toHaveTextContent(/^Sleep$/);
    expect(within(piece!).getByRole("button")).toHaveClass("bg-muted");
  });

  it("plans Monday's first night around Sunday, loaded beside the week but not drawn", () => {
    const sunday = addDays(MONDAY, -1);
    const party = {
      ...event("Party", "22:00", "23:00", sunday),
      timing: { kind: "timed" as const, start: ny("22:00", sunday), end: ny("01:00", MONDAY) },
    };
    renderWeek({ [sunday]: [party] }, true);
    expect(screen.getAllByRole("group")).toHaveLength(7);
    expect(screen.queryByRole("group", { name: "Sunday, Dec 6" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Sleep · after Party, 1am to 9am" }),
    ).toBeInTheDocument();
  });

  it("across the month and year end, a New Year's Day that starts awake starts the week at 00:00", () => {
    const monday = "2026-12-28" as LocalDate; // the week runs to Sunday 2027-01-03
    const [eve, newYear] = ["2026-12-31", "2027-01-01"] as LocalDate[];
    const party = {
      ...event("Party", "22:00", "23:00", eve!),
      timing: { kind: "timed" as const, start: ny("22:00", eve!), end: ny("01:00", newYear!) },
    };
    renderWeek({ [eve!]: [party] }, true, monday);
    expect(screen.getAllByRole("group")).toHaveLength(7);
    const piece = basic(eve!, "sleep"); // New Year's Eve's night, on New Year's Day's column
    expect(within(piece!).getByRole("button")).toHaveAccessibleName(
      "Sleep · after Party, 1am to 9am",
    );
    expect(piece?.style.top).toBe(`${60 * PX}px`); // 1am on a week from 00:00
    expect(basic(addDays(monday, -1), "sleep")?.style.top).toBe("0px"); // Monday asleep from 00:00
  });
});
