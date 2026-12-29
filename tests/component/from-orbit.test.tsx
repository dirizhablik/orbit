process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import {
  DEFAULT_ROUTINE,
  type BasicsContext,
  type RoutineSuggestion,
} from "@/modules/basics/domain";
import { addDays, type CalendarItem } from "@/modules/events/domain";
import {
  canonicalInstant,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // EST: New York = UTC-5
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const NEW_ID = "99999999-9999-4999-8999-999999999999";

/** New York wall time on DATE as a canonical instant ("12:30" -> 17:30Z). */
const ny = (hm: string): Instant => {
  const [h, m] = hm.split(":").map(Number);
  return canonicalInstant(Date.UTC(2026, 11, 8, h! + 5, m));
};

const event = (id: string, title: string, start: string, end: string): CalendarItem => ({
  key: `event:${id}`,
  kind: "event",
  title,
  timing: { kind: "timed", start: ny(start), end: ny(end) },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: null,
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

const ctx = (over: Partial<BasicsContext> = {}): BasicsContext => ({
  routine: DEFAULT_ROUTINE,
  places: [],
  walks: [],
  overrides: [],
  sleepOverrides: [],
  ...over,
});

function fakeActions() {
  return {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: NEW_ID as never,
      undo: { kind: "delete", eventId: NEW_ID } as never,
    })),
    update: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      undo: { kind: "patch", eventId: ID_1, fields: {} } as never,
    })),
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

function renderToday(
  items: CalendarItem[],
  basics = ctx(),
  dismissed: string[] = [],
  routineSuggestions: RoutineSuggestion[] = [],
) {
  const actions = fakeActions();
  const notices = {
    dismissed,
    routineSuggestions,
    actions: {
      dismiss: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
      log: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
      answerRoutine: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    },
  };
  render(
    <EditorProvider actions={actions}>
      <TodayView
        date={DATE}
        today={DATE}
        now={Date.parse(ny("08:00"))}
        day={{ date: DATE, allDay: [], timed: items, due: [] }}
        nextDay={{ date: addDays(DATE, 1), allDay: [], timed: [], due: [] }}
        dueDays={[]}
        showDue={false}
        tasks={{ needsTime: [], slots: {}, canvas: [], asOf: 0 }}
        areas={[]}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
        basics={basics}
        notices={notices}
      />
    </EditorProvider>,
  );
  return { actions, ...notices.actions };
}

const panel = () => screen.getByRole("region", { name: "From Orbit" });
const settle = () => act(() => Promise.resolve());

// Lab (an Orbit event) runs through lunch's window: no time for lunch, unless Lab ends at 2:30pm.
const LAB = event(ID_1, "Lab", "11:00", "14:45");
// Rehearsal covers 6:30pm: dinner moves to 7:30pm, a notice with no fix.
const REHEARSAL = event(ID_2, "Rehearsal", "17:45", "19:30");

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  vi.setSystemTime(new Date(ny("08:00")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("From Orbit on Today", () => {
  it("with two notices the pager reads 1 of 2, and Next message shows the second", () => {
    renderToday([LAB, REHEARSAL]);
    const from = panel();
    expect(within(from).getByText("There's no time for lunch today")).toBeInTheDocument();
    expect(from).toHaveTextContent("1 of 2");
    fireEvent.click(within(from).getByRole("button", { name: "Next message" }));
    expect(from).toHaveTextContent("2 of 2");
    expect(within(from).getByText("Dinner moved to 7:30pm")).toBeInTheDocument();
    expect(within(from).getByText("Rehearsal runs through 6:30pm.")).toBeInTheDocument();
    fireEvent.click(within(from).getByRole("button", { name: "Previous message" }));
    expect(within(from).getByText("There's no time for lunch today")).toBeInTheDocument();
  });

  it("a routine suggestion says it once; Make it usual answers accepted, Not now answers dismissed", () => {
    const suggestion = { id: "routine:lunch:810", meal: "lunch" as const, minute: 810 };
    const { answerRoutine } = renderToday([], ctx(), [], [suggestion]);
    expect(
      within(panel()).getByText("You eat lunch around 1:30pm. Make that your usual?"),
    ).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Make it usual" }));
    expect(answerRoutine).toHaveBeenCalledWith({ meal: "lunch", minute: 810, accept: true });
    expect(screen.queryByRole("region", { name: "From Orbit" })).toBeNull();
  });

  it("Not now on a routine suggestion hides it for good", () => {
    const suggestion = { id: "routine:lunch:810", meal: "lunch" as const, minute: 810 };
    const { answerRoutine, dismiss } = renderToday([], ctx(), [], [suggestion]);
    fireEvent.click(within(panel()).getByRole("button", { name: "Not now" }));
    expect(answerRoutine).toHaveBeenCalledWith({ meal: "lunch", minute: 810, accept: false });
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("sits above Not scheduled yet", () => {
    renderToday([LAB]);
    const notScheduled = screen.getByRole("heading", { name: "Not scheduled yet" });
    expect(
      panel().compareDocumentPosition(notScheduled) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("the fix for an end_event reschedules the event to end earlier, toasts with Undo, and logs it accepted", async () => {
    const { actions, log } = renderToday([LAB]);
    fireEvent.click(
      within(panel()).getByRole("button", { name: "End Lab at 2:30pm, eat at 2:30pm" }),
    );
    expect(actions.update).toHaveBeenCalledWith({
      target: { kind: "event", id: ID_1 },
      patch: { timing: { kind: "timed", start: ny("11:00"), end: ny("14:30") } },
    });
    expect(log).toHaveBeenCalledWith({
      kind: "meal_fix",
      areaId: null,
      at: ny("14:30"),
      outcome: "accepted",
    });
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lab now ends at 2:30pm");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(actions.undo).toHaveBeenCalledWith({ kind: "patch", eventId: ID_1, fields: {} });
  });

  it("on a repeating Orbit event the fix changes only that occurrence, with no scope question", async () => {
    const occurrence = { kind: "occurrence", seriesId: ID_1, originalStart: ny("11:00") } as const;
    const weekly = {
      ...LAB,
      key: `event:${ID_1}:${ny("11:00")}`,
      ref: occurrence as never,
      repeat: "Weekly on Tuesday",
    };
    const { actions, log } = renderToday([weekly]);
    fireEvent.click(
      within(panel()).getByRole("button", { name: "End Lab at 2:30pm, eat at 2:30pm" }),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(actions.update).toHaveBeenCalledWith({
      target: occurrence,
      patch: { timing: { kind: "timed", start: ny("11:00"), end: ny("14:30") } },
      scope: "this",
    });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ outcome: "accepted" }));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Lab now ends at 2:30pm");
  });

  it("a fix the editor can't start logs nothing and the notice stays", () => {
    const { actions, log } = renderToday([{ ...LAB, ref: null }]);
    fireEvent.click(
      within(panel()).getByRole("button", { name: "End Lab at 2:30pm, eat at 2:30pm" }),
    );
    expect(actions.update).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(within(panel()).getByText("There's no time for lunch today")).toBeInTheDocument();
  });

  it("add_snack adds a 15-minute Snack event at the fix time, with Undo", async () => {
    const skipped = ctx({
      overrides: [{ date: DATE, meal: "lunch", skipped: true, movedMinute: null }],
    });
    const { actions, log, dismiss } = renderToday(
      [event(ID_2, "Seminar", "14:00", "16:00")],
      skipped,
    );
    expect(within(panel()).getByText("You skipped lunch")).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Add a snack at 1:45pm" }));
    expect(actions.create).toHaveBeenCalledWith({
      title: "Snack",
      timing: { kind: "timed", start: ny("13:45"), end: ny("14:00") },
      lifeAreaId: null,
      location: null,
      meetingLink: null,
      notes: null,
      busy: true,
    });
    expect(log).toHaveBeenCalledWith({
      kind: "snack",
      areaId: null,
      at: ny("13:45"),
      outcome: "accepted",
    });
    expect(log).toHaveBeenCalledTimes(1); // stored as dismissed for the day, but not logged so
    // The snack doesn't change what the rule sees, so the notice is stored as gone for the day.
    expect(dismiss).toHaveBeenCalledWith({ id: `skipped:${DATE}:lunch`, date: DATE });
    expect(screen.queryByText("You skipped lunch")).not.toBeInTheDocument();
    // Drawn at once, before the server answers.
    expect(screen.getByRole("button", { name: /^Snack,/ })).toBeInTheDocument();
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Snack added at 1:45pm");
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("Not now dismisses for the day, logs it dismissed, and the notice disappears at once", () => {
    const { dismiss, log } = renderToday([LAB]);
    dismiss.mockReturnValueOnce(new Promise(() => {})); // still saving
    fireEvent.click(within(panel()).getByRole("button", { name: "Not now" }));
    expect(dismiss).toHaveBeenCalledWith({ id: `no_time:${DATE}:lunch`, date: DATE });
    expect(log).toHaveBeenCalledWith({
      kind: "meal_fix",
      areaId: null,
      at: ny("14:30"),
      outcome: "dismissed",
    });
    expect(screen.queryByText("There's no time for lunch today")).not.toBeInTheDocument();
  });

  it("a dismissal that fails to save brings the notice back", async () => {
    const { dismiss } = renderToday([LAB]);
    dismiss.mockResolvedValueOnce({ ok: false } as never);
    fireEvent.click(within(panel()).getByRole("button", { name: "Not now" }));
    await settle();
    expect(within(panel()).getByText("There's no time for lunch today")).toBeInTheDocument();
  });

  it("Got it shows for a notice with no fix, and dismisses without logging", () => {
    const { dismiss, log } = renderToday([REHEARSAL]);
    const from = panel();
    expect(within(from).queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
    fireEvent.click(within(from).getByRole("button", { name: "Got it" }));
    expect(dismiss).toHaveBeenCalledWith({ id: `moved:${DATE}:dinner`, date: DATE });
    expect(log).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "From Orbit" })).not.toBeInTheDocument();
  });

  it("a notice dismissed earlier today does not show", () => {
    renderToday([LAB, REHEARSAL], ctx(), [`no_time:${DATE}:lunch`]);
    expect(within(panel()).getByText("Dinner moved to 7:30pm")).toBeInTheDocument();
    expect(panel()).not.toHaveTextContent("of 2");
  });
});
