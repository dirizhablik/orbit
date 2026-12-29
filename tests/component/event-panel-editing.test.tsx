import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { WeekView } from "@/components/calendar/week-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import { addDays, type CalendarDay, type CalendarItem } from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { makeArea } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday
const MONDAY = "2026-12-07" as LocalDate;
const FITNESS = "00000000-0000-4000-8000-000000000003" as LifeAreaId;
const AREAS = [makeArea({ id: FITNESS, name: "Fitness", kind: "fitness" })];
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

function renderToday(items: CalendarItem[] = [lecture]) {
  const actions = fakeActions();
  const day: CalendarDay = { date: DATE, allDay: [], timed: items, due: [] };
  render(
    <EditorProvider actions={actions}>
      <TodayView
        date={DATE}
        today={DATE}
        now={Date.parse("2026-12-08T13:00:00Z")}
        day={day}
        dueDays={[]}
        showDue={false}
        tasks={{ needsTime: [], slots: {}, canvas: [], asOf: 0 }}
        areas={AREAS}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
      />
    </EditorProvider>,
  );
  return { actions, user: userEvent.setup() };
}

function renderWeek() {
  const actions = fakeActions();
  const days: CalendarDay[] = Array.from({ length: 7 }, (_, i) => ({
    date: addDays(MONDAY, i),
    allDay: [],
    timed: addDays(MONDAY, i) === DATE ? [lecture] : [],
    due: [],
  }));
  render(
    <EditorProvider actions={actions}>
      <WeekView
        start={MONDAY}
        today={DATE}
        now={Date.parse("2026-12-08T13:00:00Z")}
        days={days}
        tasks={{ needsTime: [], asOf: 0 }}
        areas={AREAS}
        asOf={0}
        zone={NY}
        timeFormat="12h"
        windowNotes={{ before: null, after: null }}
      />
    </EditorProvider>,
  );
  return { actions, user: userEvent.setup() };
}

const block = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`) });
const card = () => screen.getByRole("dialog");
const panel = () => screen.getByRole("region", { name: "Event details" });
/** Today's hours: the timeline's inner div, its top at the first visible minute. */
const timelineBackground = () => screen.getByRole("region", { name: "Timeline" }).lastElementChild!;
const phone = () =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: query === "(max-width: 760px)", media: query })),
  );

afterEach(() => vi.unstubAllGlobals());

describe("Side panel", () => {
  it('"Open details" moves the same draft into the panel without a save; closing it saves once', async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.type(within(card()).getByLabelText("Title"), " notes");
    await user.click(within(card()).getByRole("button", { name: "Open details" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
    expect(within(panel()).getByLabelText("Title")).toHaveValue("Lecture notes");
    expect(within(panel()).getByLabelText("Notes")).toHaveAttribute("rows", "8");
    await user.click(within(panel()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Event details" })).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { title: "Lecture notes" },
    });
  });

  it("on Week the same happens in the sheet", async () => {
    const { actions, user } = renderWeek();
    await user.click(block("Lecture"));
    await user.type(within(card()).getByLabelText("Location"), "Lab");
    await user.click(within(card()).getByRole("button", { name: "Open details" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
    expect(within(panel()).getByLabelText("Location")).toHaveValue("Lab");
    await user.click(within(panel()).getByRole("button", { name: "Close" }));
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { location: "Lab" },
    });
  });

  it("on a phone a block opens the panel (Today) or the sheet (Week), never the card", async () => {
    phone();
    const today = renderToday();
    await today.user.click(block("Lecture"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(panel()).getByLabelText("Title")).toHaveValue("Lecture");
    await today.user.keyboard("{Escape}");
    cleanup();

    const week = renderWeek();
    await week.user.click(block("Lecture"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(panel()).getByLabelText("Title")).toHaveValue("Lecture");
  });
});

describe("Click empty time to create", () => {
  /** A click at a wall-clock minute on Today's timeline (jsdom puts its top at y = 0). */
  async function clickAt(user: ReturnType<typeof userEvent.setup>, minute: number) {
    await user.pointer({
      keys: "[MouseLeft]",
      target: timelineBackground(),
      coords: { clientY: minute },
    });
  }

  it("10:47 opens a card for 10:30–11:30 with the title focused; Escape creates it, its area left to Orbit", async () => {
    const { actions, user } = renderToday([]);
    await clickAt(user, 10 * 60 + 47);
    const title = within(card()).getByLabelText("Title");
    expect(title).toHaveFocus();
    expect(within(card()).getByLabelText("Start time")).toHaveValue("10:30");
    expect(within(card()).getByLabelText("End time")).toHaveValue("11:30");
    const draft = document.querySelector("[data-draft-block]");
    expect(draft).toHaveTextContent("(No title)");

    await user.type(title, "Gym");
    expect(within(card()).getByLabelText("Area")).toHaveDisplayValue("No area");
    expect(document.querySelector("[data-draft-block]")).toHaveTextContent("Gym");
    await user.keyboard("{Escape}");
    expect(actions.create).toHaveBeenCalledTimes(1);
    expect(actions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Gym",
        timing: timed("2026-12-08T15:30:00Z", "2026-12-08T16:30:00Z"),
        lifeAreaId: null,
      }),
    );
    expect(await screen.findByText("Event added")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("Enter in the title creates it, as Escape does", async () => {
    const { actions, user } = renderToday([]);
    await clickAt(user, 10 * 60 + 47);
    await user.type(within(card()).getByLabelText("Title"), "Gym{Enter}");
    expect(actions.create).toHaveBeenCalledTimes(1);
    expect(actions.create).toHaveBeenCalledWith(expect.objectContaining({ title: "Gym" }));
    expect(screen.queryByRole("dialog", { name: "Edit event" })).toBeNull();
  });

  it("Escape with an empty title makes nothing", async () => {
    const { actions, user } = renderToday([]);
    await clickAt(user, 10 * 60 + 47);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(actions.create).not.toHaveBeenCalled();
  });

  it("a click on empty time while a card is open closes it and makes nothing", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await clickAt(user, 14 * 60);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    expect(actions.create).not.toHaveBeenCalled();
  });

  it("on Week a click in a day's column opens a card on that day (0.6 px a minute)", async () => {
    const { user } = renderWeek();
    await user.pointer({
      keys: "[MouseLeft]",
      target: screen.getByRole("group", { name: "Wednesday, Dec 9" }),
      coords: { clientY: (10 * 60 + 47) * 0.6 },
    });
    expect(within(card()).getByLabelText("Starts")).toHaveValue("2026-12-09");
    expect(within(card()).getByLabelText("Start time")).toHaveValue("10:30");
    expect(document.querySelector("[data-draft-block]")).toHaveTextContent("(No title)");
  });

  it("a click on a block opens it, not a new event", async () => {
    const { user } = renderToday();
    fireEvent.click(block("Lecture"));
    expect(within(card()).getByLabelText("Title")).toHaveValue("Lecture");
    expect(document.querySelector("[data-draft-block]")).toBeNull();
    await user.keyboard("{Escape}");
  });
});
