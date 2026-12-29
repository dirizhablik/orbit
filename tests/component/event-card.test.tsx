import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { MonthView } from "@/components/calendar/month-grid";
import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider } from "@/components/editor/editor-provider";
import {
  addDays,
  type CalendarDay,
  type CalendarItem,
  type RepeatRule,
} from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { makeArea } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate;
const SCHOOL = "00000000-0000-4000-8000-000000000001" as LifeAreaId;
const AREAS = [makeArea({ id: SCHOOL, name: "School" })];
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const UNDO = { kind: "patch", eventId: ID_1, fields: { title: "Lecture" } } as const;

const timed = (start: string, end: string) =>
  ({ kind: "timed", start: start as Instant, end: end as Instant }) as const;

const lecture: CalendarItem = {
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z"), // 9–10am New York
  lifeAreaId: SCHOOL,
  origin: null,
  sourceColor: null,
  location: "Room 1",
  notes: "Bring laptop",
  meetingLink: "https://meet.example/abc",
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
const seminar: CalendarItem = {
  ...lecture,
  key: "event:2",
  title: "Seminar",
  timing: timed("2026-12-08T17:00:00Z", "2026-12-08T18:00:00Z"), // 12–1pm
  lifeAreaId: null,
  location: null,
  notes: null,
  meetingLink: null,
  ref: { kind: "event", id: ID_2 as never },
};
const standup: CalendarItem = {
  ...seminar,
  key: "occ:1",
  title: "Standup",
  timing: timed("2026-12-08T20:00:00Z", "2026-12-08T20:30:00Z"),
  ref: {
    kind: "occurrence",
    seriesId: ID_2 as never,
    originalStart: "2026-12-08T20:00:00Z" as Instant,
  },
  repeat: "Weekly on Monday",
};
const essay: CalendarItem = {
  ...seminar,
  key: "task:1",
  kind: "due",
  title: "Essay",
  timing: { kind: "due", at: null, date: DATE },
  origin: { provider: "canvas", calendarName: "Canvas" },
  ref: null,
};

const TASK_ID = "33333333-3333-4333-8333-333333333333" as never;
const groceries: CalendarItem = {
  ...seminar,
  key: "event:3",
  title: "Buy groceries",
  task: { id: TASK_ID, done: false, blockStart: null, missed: false },
};

function fakeActions() {
  return {
    create: vi.fn(async () => ({ ok: false as const })),
    update: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    delete: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
    undo: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
    // Unused here: these views save no tasks.
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(async () => ({ ok: true as const, savedAt: 0, undo: UNDO as never })),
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

function renderToday(timedItems: CalendarItem[] = [lecture, seminar], due: CalendarItem[] = []) {
  const actions = fakeActions();
  const day: CalendarDay = { date: DATE, allDay: [], timed: timedItems, due: [] };
  render(
    <EditorProvider actions={actions}>
      <TodayView
        date={DATE}
        today={DATE}
        now={Date.parse("2026-12-08T13:00:00Z")}
        day={day}
        dueDays={[{ ...day, due }]}
        showDue={due.length > 0}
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

const block = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`) });
const card = () => screen.getByRole("dialog");
const field = (label: string) => within(card()).getByLabelText(label);

afterEach(() => vi.unstubAllGlobals());

describe("EventCard", () => {
  it("clicking a block opens a dialog with every field holding the item's values", async () => {
    const { user } = renderToday();
    await user.click(block("Lecture"));
    expect(field("Title")).toHaveValue("Lecture");
    expect(field("Title")).toHaveAttribute("placeholder", "Add title");
    expect(field("All day")).not.toBeChecked();
    expect(field("Starts")).toHaveValue("2026-12-08");
    expect(field("Start time")).toHaveValue("09:00");
    expect(field("Ends")).toHaveValue("2026-12-08");
    expect(field("End time")).toHaveValue("10:00");
    expect(field("Area")).toHaveDisplayValue("School");
    expect(
      within(field("Area"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["No area", "School"]);
    expect(field("Location")).toHaveValue("Room 1");
    expect(field("Meeting link")).toHaveValue("https://meet.example/abc");
    expect(field("Notes")).toHaveValue("Bring laptop");
    expect(field("Notes")).toHaveAttribute("rows", "3");
    expect(within(card()).getByRole("button", { name: "Busy" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(card()).getByRole("button", { name: "Free" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(field("Repeats")).toHaveDisplayValue("Does not repeat");
    const buttons = within(card())
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons.slice(-2)).toEqual(["Delete", "Open details"]);
  });

  it("typing a title then Escape saves once, and focus is back on the block", async () => {
    const { actions, user } = renderToday();
    const opener = block("Lecture");
    await user.click(opener);
    await user.clear(field("Title"));
    await user.type(field("Title"), "Exam review");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { title: "Exam review" },
    });
    expect(opener).toHaveFocus();
    expect(await screen.findByText("Event updated")).toBeInTheDocument();
  });

  it("a click outside the card saves", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.clear(field("Location"));
    await user.type(field("Location"), "Lab");
    await user.click(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { location: "Lab" },
    });
  });

  it("opening another block saves the first, then opens the second", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.click(within(card()).getByRole("button", { name: "Free" }));
    await user.click(block("Seminar"));
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({ target: lecture.ref, patch: { busy: false } });
    expect(field("Title")).toHaveValue("Seminar");
  });

  it('an occurrence can switch "All day" and shows its rule', async () => {
    const { user } = renderToday([standup]);
    await user.click(block("Standup"));
    expect(field("All day")).toBeEnabled();
    expect(within(card()).queryByText("Change all events in 3d")).toBeNull();
    expect(within(card()).getByText("Repeats")).toBeInTheDocument();
    expect(within(card()).getByText("Weekly on Monday")).toBeInTheDocument();
  });

  it("a meeting link shows Join; a script link shows none, is marked invalid and isn't saved", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    const join = within(card()).getByRole("link", { name: "Join" });
    expect(join).toHaveAttribute("href", "https://meet.example/abc");
    expect(join).toHaveAttribute("target", "_blank");
    expect(join.getAttribute("rel")).toContain("noopener");

    await user.clear(field("Meeting link"));
    await user.type(field("Meeting link"), "javascript:alert(1)");
    expect(within(card()).queryByRole("link", { name: "Join" })).toBeNull();
    expect(field("Meeting link")).toHaveAttribute("aria-invalid", "true");
    expect(field("Meeting link")).toHaveAccessibleDescription(/http/);
    await user.type(field("Notes"), "!");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { notes: "Bring laptop!" },
    });
  });

  it("imported notes and location over the limits are marked invalid and left out of the save", async () => {
    const long = { ...lecture, notes: "n".repeat(10_002), location: "l".repeat(501) };
    const { actions, user } = renderToday([long]);
    await user.click(block("Lecture"));
    expect(field("Notes")).toHaveAttribute("aria-invalid", "true");
    expect(field("Notes")).toHaveAccessibleDescription("Notes can be up to 10,000 characters.");
    expect(field("Location")).toHaveAttribute("aria-invalid", "true");
    expect(field("Location")).toHaveAccessibleDescription("Location can be up to 500 characters.");
    fireEvent.change(field("Notes"), { target: { value: "n".repeat(10_001) } }); // still over
    await user.type(field("Title"), " 2");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { title: "Lecture 2" },
    });
  });

  it('"New event" works from the keyboard: the card opens at the next half hour with the title focused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-08T15:20:00Z")); // 10:20 in New York
    try {
      const { actions, user } = renderToday();
      await act(() => vi.advanceTimersByTimeAsync(0)); // the clock moves from render time to now
      screen.getByRole("button", { name: "New event" }).focus();
      await user.keyboard("{Enter}");
      expect(field("Title")).toHaveFocus();
      expect(field("Starts")).toHaveValue(DATE);
      expect(field("Start time")).toHaveValue("10:30");
      expect(document.querySelector("[data-draft-block]")).not.toBeNull();
      await user.keyboard("Office hours{Escape}");
      expect(actions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Office hours",
          timing: timed("2026-12-08T15:30:00Z", "2026-12-08T16:30:00Z"),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("Enter in the title creates a new event and closes the card, as Escape does", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-08T15:20:00Z")); // 10:20 in New York
    try {
      const { actions, user } = renderToday();
      await act(() => vi.advanceTimersByTimeAsync(0));
      screen.getByRole("button", { name: "New event" }).focus();
      await user.keyboard("{Enter}");
      await user.keyboard("Office hours{Enter}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(actions.create).toHaveBeenCalledTimes(1);
      expect(actions.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Office hours" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("Enter in an existing event's title saves once and closes", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.clear(field("Title"));
    await user.type(field("Title"), "Exam review{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { title: "Exam review" },
    });
  });

  it('an end before the start marks "Ends" invalid and saves everything but the timing', async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    fireEvent.change(field("End time"), { target: { value: "08:00" } });
    expect(field("Ends")).toHaveAttribute("aria-invalid", "true");
    expect(field("End time")).toHaveAccessibleDescription(/after/);
    await user.type(field("Location"), "!");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { location: "Room 1!" },
    });
  });

  it("changing the start keeps the duration", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    fireEvent.change(field("Start time"), { target: { value: "11:30" } });
    expect(field("End time")).toHaveValue("12:30");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { timing: timed("2026-12-08T16:30:00Z", "2026-12-08T17:30:00Z") },
    });
  });

  it('"Delete" deletes the item, then "Event deleted" with Undo', async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.click(within(card()).getByRole("button", { name: "Delete" }));
    expect(actions.delete).toHaveBeenCalledWith({ target: lecture.ref });
    expect(actions.update).not.toHaveBeenCalled();
    expect(await screen.findByText("Event deleted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("a due item opens the read-only panel: no form, no Delete", async () => {
    const { user } = renderToday([], [essay]);
    await user.click(screen.getByRole("button", { name: /Essay/ }));
    const panel = screen.getByRole("region", { name: "Event details" });
    expect(within(panel).getByRole("heading", { name: "Essay" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("on a phone (760px and below) a block opens the panel, never the card", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: query === "(max-width: 760px)", media: query })),
    );
    const { user } = renderToday();
    await user.click(block("Lecture"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Event details" })).toBeInTheDocument();
  });
});

describe("Repeats", () => {
  const options = () =>
    within(field("Repeats"))
      .getAllByRole("option")
      .map((o) => o.textContent);
  const weeklyTue: RepeatRule = {
    freq: "weekly",
    interval: 1,
    days: ["TU"],
    weekStart: "MO",
    end: { kind: "never" },
  };
  // Standup is on Tuesday Dec 8, 3pm in New York.
  const weeklySeries = { ...standup, repeat: "Weekly on Tuesday", rule: weeklyTue };
  const biweekly = {
    ...standup,
    repeat: "Every 2 weeks on Tuesday",
    rule: { ...weeklyTue, interval: 2 },
  };

  it("a new event's Repeats lists Google's presets for its start", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-08T15:20:00Z"));
    try {
      const { user } = renderToday();
      await act(() => vi.advanceTimersByTimeAsync(0));
      screen.getByRole("button", { name: "New event" }).focus();
      await user.keyboard("{Enter}");
      expect(field("Repeats").tagName).toBe("SELECT");
      expect(field("Repeats")).toHaveDisplayValue("Does not repeat");
      expect(options()).toEqual([
        "Does not repeat",
        "Daily",
        "Weekly on Tuesday",
        "Monthly on the second Tuesday",
        "Monthly on day 8",
        "Annually on December 8",
        "Every weekday (Monday to Friday)",
        "Custom…",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a one-off made Daily in the card saves the rule; the toast reads Event now repeats", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.selectOptions(field("Repeats"), "Daily");
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: { rule: { freq: "daily", interval: 1, end: { kind: "never" } } },
    });
    expect(await screen.findByText("Event now repeats")).toBeInTheDocument();
  });

  it("a weekly series shows Weekly on Tuesday selected", async () => {
    const { user } = renderToday([weeklySeries]);
    await user.click(block("Standup"));
    expect(field("Repeats")).toHaveDisplayValue("Weekly on Tuesday");
    expect(options().at(-1)).toBe("Custom…");
  });

  it("an every-2-weeks series shows its describeRule text selected above Custom…", async () => {
    const { user } = renderToday([biweekly]);
    await user.click(block("Standup"));
    expect(field("Repeats")).toHaveDisplayValue("Every 2 weeks on Tuesday");
    expect(options().slice(-2)).toEqual(["Every 2 weeks on Tuesday", "Custom…"]);
  });

  it("after picking a preset, the event's own custom rule can be picked back", async () => {
    const { actions, user } = renderToday([biweekly]);
    await user.click(block("Standup"));
    await user.selectOptions(field("Repeats"), "Weekly on Tuesday");
    expect(options().slice(-2)).toEqual(["Every 2 weeks on Tuesday", "Custom…"]);
    await user.selectOptions(field("Repeats"), "Every 2 weeks on Tuesday");
    expect(field("Repeats")).toHaveDisplayValue("Every 2 weeks on Tuesday");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("an occurrence whose series isn't loaded shows read-only text", async () => {
    const { user } = renderToday([standup]);
    await user.click(block("Standup"));
    expect(within(card()).queryByRole("combobox", { name: "Repeats" })).toBeNull();
    expect(within(card()).getByText("Weekly on Monday")).toBeInTheDocument();
  });

  it("changing the start date relabels the presets; a picked preset follows, a custom rule stays", async () => {
    const { user } = renderToday([lecture, biweekly]);
    await user.click(block("Lecture"));
    await user.selectOptions(field("Repeats"), "Weekly on Tuesday");
    fireEvent.change(field("Starts"), { target: { value: "2026-12-09" } });
    expect(field("Repeats")).toHaveDisplayValue("Weekly on Wednesday");
    expect(options()).toContain("Monthly on day 9");
    await user.keyboard("{Escape}");

    await user.click(block("Standup"));
    fireEvent.change(field("Starts"), { target: { value: "2026-12-09" } });
    expect(field("Repeats")).toHaveDisplayValue("Every 2 weeks on Tuesday");
  });

  const custom = () => screen.getByRole("dialog", { name: "Custom recurrence" });
  const inCustom = (label: string) => within(custom()).getByLabelText(label);
  const repeats = () =>
    within(screen.getByRole("dialog", { name: "Edit event" })).getByLabelText("Repeats");

  it("Custom… then Done selects the new rule's describeRule text and the close saves it", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.selectOptions(field("Repeats"), "Custom…");
    fireEvent.change(inCustom("Repeat every"), { target: { value: "2" } });
    await user.click(within(custom()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Custom recurrence" })).toBeNull();
    expect(field("Repeats")).toHaveDisplayValue("Every 2 weeks on Tuesday");
    expect(actions.update).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(actions.update).toHaveBeenCalledWith({
      target: lecture.ref,
      patch: {
        rule: {
          freq: "weekly",
          interval: 2,
          days: ["TU"],
          weekStart: "MO",
          end: { kind: "never" },
        },
      },
    });
    expect(await screen.findByText("Event now repeats")).toBeInTheDocument();
  });

  it("Custom… then Cancel keeps the previous choice", async () => {
    const { actions, user } = renderToday([weeklySeries]);
    await user.click(block("Standup"));
    await user.selectOptions(field("Repeats"), "Custom…");
    fireEvent.change(inCustom("Repeat every"), { target: { value: "3" } });
    await user.click(within(custom()).getByRole("button", { name: "Cancel" }));
    expect(field("Repeats")).toHaveDisplayValue("Weekly on Tuesday");
    await user.keyboard("{Escape}");
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("Escape in Custom… closes only it; focus is back on Repeats and the card stays open", async () => {
    const { actions, user } = renderToday();
    await user.click(block("Lecture"));
    await user.selectOptions(field("Repeats"), "Custom…");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Custom recurrence" })).toBeNull();
    expect(repeats()).toHaveDisplayValue("Does not repeat");
    expect(repeats()).toHaveFocus();
    expect(actions.update).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("Custom… then Done unchanged sends no rule on close", async () => {
    const series = {
      ...biweekly,
      rule: {
        ...biweekly.rule,
        weekStart: "SU",
        end: { kind: "until", until: "2027-02-01T04:59:59Z" as Instant },
      } as RepeatRule,
    };
    const { actions, user } = renderToday([series]);
    await user.click(block("Standup"));
    await user.selectOptions(field("Repeats"), "Custom…");
    await user.click(within(custom()).getByRole("button", { name: "Done" }));
    await user.keyboard("{Escape}");
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("Custom… shows the series' end date as stored; Done unchanged asks nothing and sends nothing", async () => {
    // buildCalendar gives the until as the date in the series' zone, whatever the profile's.
    const series = {
      ...biweekly,
      rule: { ...biweekly.rule, end: { kind: "until", until: "2027-01-31" as LocalDate } },
    } as CalendarItem;
    const { actions, user } = renderToday([series]);
    await user.click(block("Standup"));
    await user.selectOptions(field("Repeats"), "Custom…");
    expect(inCustom("End date")).toHaveValue("2027-01-31");
    await user.click(within(custom()).getByRole("button", { name: "Done" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.update).not.toHaveBeenCalled();
  });

  it("arrowing onto Custom… doesn't open it; Enter, Space or a pointer pick does", async () => {
    const { user } = renderToday();
    await user.click(block("Lecture"));
    // A closed native select fires change on the arrow keys in some browsers.
    fireEvent.keyDown(field("Repeats"), { key: "ArrowDown" });
    fireEvent.change(field("Repeats"), { target: { value: "custom" } });
    expect(screen.queryByRole("dialog", { name: "Custom recurrence" })).toBeNull();
    expect(field("Repeats")).toHaveDisplayValue("Custom…");
    fireEvent.keyDown(field("Repeats"), { key: "Enter" });
    expect(custom()).toBeVisible();
    await user.click(within(custom()).getByRole("button", { name: "Cancel" }));

    fireEvent.keyDown(repeats(), { key: "End" });
    fireEvent.change(repeats(), { target: { value: "custom" } });
    expect(screen.queryByRole("dialog", { name: "Custom recurrence" })).toBeNull();
    fireEvent.keyDown(repeats(), { key: " " });
    expect(custom()).toBeVisible();
    await user.click(within(custom()).getByRole("button", { name: "Cancel" }));

    // Arrowing on past it to a preset applies the preset; leaving Custom… unconfirmed resets it.
    fireEvent.keyDown(repeats(), { key: "ArrowDown" });
    fireEvent.change(repeats(), { target: { value: "custom" } });
    fireEvent.blur(repeats());
    expect(repeats()).toHaveDisplayValue("Does not repeat");

    fireEvent.keyDown(repeats(), { key: "ArrowDown" });
    await user.selectOptions(repeats(), "Custom…");
    expect(custom()).toBeVisible();
  });

  it("Custom… works from the side panel, and its Escape keeps the panel open", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: query === "(max-width: 760px)", media: query })),
    );
    const { user } = renderToday();
    await user.click(block("Lecture"));
    const panel = screen.getByRole("region", { name: "Event details" });
    await user.selectOptions(within(panel).getByLabelText("Repeats"), "Custom…");
    expect(custom()).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Custom recurrence" })).toBeNull();
    expect(screen.getByRole("region", { name: "Event details" })).toBeInTheDocument();
  });
});

describe("Month", () => {
  it("an item button opens the card; the day number still links to that day", async () => {
    const days: CalendarDay[] = Array.from({ length: 35 }, (_, i) => ({
      date: addDays("2026-11-30" as LocalDate, i),
      allDay: [],
      timed: [],
      due: [],
    }));
    const exam: CalendarItem = {
      ...seminar,
      title: "Final exam",
      timing: {
        kind: "all_day",
        startDate: "2026-12-10" as LocalDate,
        endDate: "2026-12-11" as LocalDate,
      },
    };
    days.find((d) => d.date === "2026-12-10")!.allDay.push(exam);
    const user = userEvent.setup();
    render(
      <EditorProvider actions={fakeActions()}>
        <MonthView
          month={"2026-12-01" as LocalDate}
          today={DATE}
          days={days}
          areas={AREAS}
          asOf={0}
          zone={NY}
          timeFormat="12h"
          windowNotes={{ before: null, after: null }}
        />
      </EditorProvider>,
    );
    expect(screen.getByRole("link", { name: "Thursday, Dec 10" })).toHaveAttribute(
      "href",
      "/?date=2026-12-10",
    );
    await user.click(screen.getByRole("button", { name: "Final exam" }));
    expect(field("Title")).toHaveValue("Final exam");
    expect(field("All day")).toBeChecked();
    expect(field("Ends")).toHaveValue("2026-12-10");
    expect(within(card()).queryByLabelText("Start time")).toBeNull();
  });

  describe("a task's block", () => {
    it("has Done and Unschedule, and no Repeats", async () => {
      const { user } = renderToday([groceries]);
      await user.click(block("Buy groceries"));
      expect(field("Done")).not.toBeChecked();
      expect(within(card()).getByRole("button", { name: "Unschedule" })).toBeInTheDocument();
      expect(within(card()).queryByRole("button", { name: "Delete" })).toBeNull();
      expect(within(card()).queryByLabelText("Repeats")).toBeNull();
      // All day would leave the task with no block (a block is timed).
      expect(within(card()).queryByLabelText("All day")).toBeNull();
    });

    it("Done sends setTaskDone and toasts Done: <title>", async () => {
      const { actions, user } = renderToday([groceries]);
      await user.click(block("Buy groceries"));
      await user.click(field("Done"));
      expect(actions.setTaskDone).toHaveBeenCalledWith({ taskId: TASK_ID, done: true });
      expect(await screen.findByText("Done: Buy groceries")).toBeInTheDocument();
    });

    it("unchecking Done sends done: false and toasts Not done: <title>", async () => {
      const done = { ...groceries, task: { ...groceries.task!, done: true } };
      const { actions, user } = renderToday([done]);
      await user.click(block("Buy groceries"));
      await user.click(field("Done"));
      expect(actions.setTaskDone).toHaveBeenCalledWith({ taskId: TASK_ID, done: false });
      expect(await screen.findByText("Not done: Buy groceries")).toBeInTheDocument();
    });

    it("Done on a missed block checks the task off", async () => {
      const missed: CalendarItem = {
        ...groceries,
        task: { ...groceries.task!, blockStart: "2026-12-08T17:00:00Z" as Instant, missed: true },
      };
      const { actions, user } = renderToday([missed]);
      await user.click(block("Buy groceries"));
      await user.click(field("Done"));
      expect(actions.setTaskDone).toHaveBeenCalledWith({ taskId: TASK_ID, done: true });
      expect(await screen.findByText("Done: Buy groceries")).toBeInTheDocument();
    });

    it("Unschedule on a done task's block toasts Unscheduled", async () => {
      const done = { ...groceries, task: { ...groceries.task!, done: true } };
      const { actions, user } = renderToday([done]);
      await user.click(block("Buy groceries"));
      await user.click(within(card()).getByRole("button", { name: "Unschedule" }));
      expect(actions.delete).toHaveBeenCalledWith({ target: groceries.ref });
      expect(await screen.findByText("Unscheduled")).toBeInTheDocument();
    });

    it("Unschedule deletes the block and toasts Back in your Inbox", async () => {
      const { actions, user } = renderToday([groceries]);
      await user.click(block("Buy groceries"));
      await user.click(within(card()).getByRole("button", { name: "Unschedule" }));
      expect(actions.delete).toHaveBeenCalledWith({ target: groceries.ref });
      expect(await screen.findByText("Back in your Inbox")).toBeInTheDocument();
    });
  });
});
