import { useEffect } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/week",
  useSearchParams: () => new URLSearchParams(),
}));

import { MonthView } from "@/components/calendar/month-grid";
import { WeekView } from "@/components/calendar/week-view";
import {
  EditorProvider,
  useEditor,
  type EditorActions,
  type Previews,
} from "@/components/editor/editor-provider";
import {
  addDays,
  monthGridRange,
  parseWeekParam,
  type CalendarDay,
  type CalendarItem,
} from "@/modules/events/domain";
import {
  TaskIdSchema,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { makeArea, makeTask } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const TODAY = "2026-12-07" as LocalDate; // a Monday

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  key: over.key ?? over.title ?? "x",
  kind: "event",
  title: "x",
  timing: { kind: "all_day", startDate: TODAY, endDate: "2026-12-08" as LocalDate },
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
  alsoLifeAreaIds: [],
  areaGuess: null,
  meetingLink: null,
  ...over,
});
const emptyDays = (from: LocalDate, count: number): CalendarDay[] =>
  Array.from({ length: count }, (_, i) => ({
    date: addDays(from, i),
    allDay: [],
    timed: [],
    due: [],
  }));

function renderWeek(
  start: LocalDate,
  edit: (days: CalendarDay[]) => void = () => {},
  needsTime: Task[] = [],
  areas: LifeArea[] = [],
) {
  const days = emptyDays(start, 7);
  edit(days);
  return render(
    <EditorProvider actions={{} as EditorActions}>
      <WeekView
        start={start}
        today={TODAY}
        now={Date.now()}
        days={days}
        tasks={{ needsTime, asOf: 0 }}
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

describe("WeekView", () => {
  it("draws events lighter when their only area is switched off", () => {
    const SLEEP = "00000000-0000-4000-8000-0000000000b1" as LifeAreaId;
    const off = [makeArea({ id: SLEEP, name: "Sleep", counts: false })];
    renderWeek(
      TODAY,
      (days) => {
        days[0]!.allDay.push(item({ title: "Retreat", lifeAreaId: SLEEP }));
        days[0]!.timed.push(
          item({
            title: "Nap",
            lifeAreaId: SLEEP,
            timing: {
              kind: "timed",
              start: "2026-12-07T15:00:00.000Z" as Instant,
              end: "2026-12-07T16:00:00.000Z" as Instant,
            },
          }),
        );
      },
      [],
      off,
    );
    for (const name of [/Retreat/, /Nap/])
      expect(screen.getByRole("button", { name }).closest("[data-counts]")).toHaveAttribute(
        "data-counts",
        "false",
      );
  });

  it("draws every hour from 1am, and a week without today opens scrolled to the wake hour", () => {
    renderWeek("2026-12-14" as LocalDate);
    const grid = screen.getByRole("region", { name: "Week timeline" });
    expect(within(grid).getByText("1am")).toBeInTheDocument();
    expect(grid.scrollTop).toBe(480 * 0.6 - 40);
  });

  it('"New event" on this week starts today at the next half hour', () => {
    renderWeek(TODAY);
    fireEvent.click(screen.getByRole("button", { name: "New event" }));
    const card = screen.getByRole("dialog");
    expect(within(card).getByLabelText("Starts")).toHaveValue(TODAY);
    expect(within(card).getByLabelText("Start time")).toHaveValue("10:30"); // now is 10:20
  });

  it('"New event" on a week without today starts at 9:00 on its first day', () => {
    renderWeek("2026-12-14" as LocalDate);
    fireEvent.click(screen.getByRole("button", { name: "New event" }));
    const card = screen.getByRole("dialog");
    expect(within(card).getByLabelText("Starts")).toHaveValue("2026-12-14");
    expect(within(card).getByLabelText("Start time")).toHaveValue("09:00");
  });

  it("a Wednesday ?start= shows the week from Monday", () => {
    renderWeek(parseWeekParam("2026-12-09", TODAY, "monday"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dec 7 – Dec 13");
    const days = screen.getAllByRole("link", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+$/ });
    expect(days.map((d) => d.textContent)).toEqual([
      "Mon7",
      "Tue8",
      "Wed9",
      "Thu10",
      "Fri11",
      "Sat12",
      "Sun13",
    ]);
  });

  it("a 10h day header is red and the sentence says it is heavy", () => {
    renderWeek(TODAY, (days) => {
      days[1]!.timed.push(
        item({
          title: "Lab shift",
          timing: {
            kind: "timed",
            start: "2026-12-08T13:00:00Z" as Instant,
            end: "2026-12-08T23:00:00Z" as Instant,
          },
        }),
      );
    });
    expect(screen.getByText("10h planned")).toHaveClass("text-destructive");
    // Screen readers hear which day a block is on.
    const tuesday = screen.getByRole("group", { name: "Tuesday, Dec 8" });
    expect(within(tuesday).getByRole("button", { name: /^Lab shift/ })).toBeInTheDocument();
    expect(screen.getByText(/Tuesday is heavy\./)).toBeInTheDocument();
  });

  it("9h 36m is heavy for the default 16h awake day, and a switched-off Sleep event adds nothing", () => {
    const SLEEP = "00000000-0000-4000-8000-0000000000b1" as LifeAreaId;
    renderWeek(
      TODAY,
      (days) => {
        days[1]!.timed.push(
          item({
            title: "Sleep",
            lifeAreaId: SLEEP,
            repeat: "Every day",
            timing: {
              kind: "timed",
              start: "2026-12-08T05:00:00Z" as Instant, // 00:00 to 08:00 New York
              end: "2026-12-08T13:00:00Z" as Instant,
            },
          }),
          item({
            title: "Lab shift",
            timing: {
              kind: "timed",
              start: "2026-12-08T13:00:00Z" as Instant,
              end: "2026-12-08T22:36:00Z" as Instant,
            },
          }),
        );
      },
      [],
      [makeArea({ id: SLEEP, name: "Sleep", counts: false })],
    );
    expect(screen.getByText("9h 36m planned")).toHaveClass("text-destructive");
    expect(screen.getByText(/Tuesday is heavy\./)).toBeInTheDocument();
  });

  it('the top row shows "Missed: …" for an overdue item', () => {
    renderWeek(TODAY, (days) => {
      days[0]!.due.push(
        item({
          kind: "due",
          title: "Reading quiz",
          origin: { provider: "canvas", calendarName: "Canvas" },
          sourceColor: null,
          busy: false,
          overdue: true,
          timing: { kind: "due", at: "2026-12-07T14:00:00Z" as Instant, date: TODAY },
        }),
      );
      days[3]!.due.push(
        item({
          kind: "due",
          title: "Problem set",
          origin: { provider: "canvas", calendarName: "Canvas" },
          sourceColor: null,
          busy: false,
          timing: { kind: "due", at: null, date: "2026-12-10" as LocalDate },
        }),
      );
    });
    expect(screen.getByRole("button", { name: "Missed: Reading quiz" })).toHaveClass(
      "text-destructive",
    );
    expect(screen.getByRole("button", { name: "Due: Problem set" })).toBeInTheDocument();
  });

  it('an empty week says "Nothing planned." instead of naming every day', () => {
    renderWeek(TODAY);
    expect(screen.getByText("Nothing planned.")).toBeInTheDocument();
    expect(screen.queryByText(/are open\./)).toBeNull();
  });

  it("an answer's ghost sits in the day's event lanes, beside the event it overlaps", () => {
    let show: (p: Previews) => void = () => {};
    function Probe() {
      const { showPreviews } = useEditor();
      useEffect(() => {
        show = showPreviews;
      }, [showPreviews]);
      return null;
    }
    const days = emptyDays(TODAY, 7);
    days[0]!.timed.push(
      item({
        title: "Nap",
        timing: {
          kind: "timed",
          start: "2026-12-07T15:00:00.000Z" as Instant,
          end: "2026-12-07T16:00:00.000Z" as Instant,
        },
      }),
    );
    const { container } = render(
      <EditorProvider actions={{} as EditorActions}>
        <Probe />
        <WeekView
          start={TODAY}
          today={TODAY}
          now={Date.now()}
          days={days}
          tasks={{ needsTime: [], asOf: 0 }}
          areas={[]}
          asOf={0}
          zone={NY}
          timeFormat="12h"
          windowNotes={{ before: null, after: null }}
        />
      </EditorProvider>,
    );
    act(() =>
      show({
        adds: [
          {
            date: TODAY,
            start: 600,
            end: 660,
            title: "Gym",
            lifeAreaId: null,
            overlaps: false,
            movedFrom: null,
          },
        ],
        leaving: [],
      }),
    );
    const ghost = container.querySelector("[data-add-ghost]")!;
    const nap = screen.getByRole("button", { name: /^Nap/ }).closest("[data-flip-key]")!;
    expect(ghost.parentElement).toBe(nap.parentElement);
  });

  it("Month opens today's month from a week that spans two months", () => {
    const start = "2026-12-28" as LocalDate;
    render(
      <EditorProvider actions={{} as EditorActions}>
        <WeekView
          start={start}
          today={"2027-01-01" as LocalDate}
          now={Date.now()}
          days={emptyDays(start, 7)}
          tasks={{ needsTime: [], asOf: 0 }}
          areas={[]}
          asOf={0}
          zone={NY}
          timeFormat="12h"
          windowNotes={{ before: null, after: null }}
        />
      </EditorProvider>,
    );
    expect(screen.getByRole("link", { name: "Month" })).toHaveAttribute(
      "href",
      "/week?view=month&month=2027-01",
    );
  });

  it("a day name links to Today for that date", () => {
    renderWeek(TODAY);
    expect(screen.getByRole("link", { name: "Tue 8" })).toHaveAttribute(
      "href",
      "/?date=2026-12-08",
    );
  });
});

describe("MonthView", () => {
  it("marks a day an open answer adds to or moves an event off with data-plan-day", () => {
    const month = "2026-12-01" as LocalDate;
    const days = emptyDays(monthGridRange(month, "monday").from, 35);
    let show: (p: Previews) => void = () => {};
    function Probe() {
      const { showPreviews } = useEditor();
      useEffect(() => {
        show = showPreviews;
      }, [showPreviews]);
      return null;
    }
    const { container } = render(
      <EditorProvider actions={{} as EditorActions}>
        <Probe />
        <MonthView
          month={month}
          today={TODAY}
          days={days}
          areas={[]}
          asOf={0}
          zone={NY}
          timeFormat="12h"
          windowNotes={{ before: null, after: null }}
        />
      </EditorProvider>,
    );
    expect(container.querySelectorAll("[data-plan-day]")).toHaveLength(0);
    act(() =>
      show({
        adds: [
          {
            date: "2026-12-12" as LocalDate,
            start: 540,
            end: 600,
            title: "Gym",
            lifeAreaId: null,
            overlaps: false,
            movedFrom: null,
          },
        ],
        leaving: [{ key: "event:1", date: "2026-12-11" as LocalDate }],
      }),
    );
    expect(container.querySelectorAll("[data-plan-day]")).toHaveLength(2);
  });

  it('Month shows at most 3 big items per day, then "2 more"', () => {
    const month = "2026-12-01" as LocalDate;
    const range = monthGridRange(month, "monday");
    const days = emptyDays(range.from, 35);
    const tenth = days.find((d) => d.date === "2026-12-10")!;
    for (const title of ["Exam 1", "Exam 2", "Exam 3", "Exam 4", "Exam 5"])
      tenth.allDay.push(item({ title }));
    render(
      <EditorProvider actions={{} as EditorActions}>
        <MonthView
          month={month}
          today={TODAY}
          days={days}
          areas={[]}
          asOf={0}
          zone={NY}
          timeFormat="12h"
          windowNotes={{ before: null, after: null }}
        />
      </EditorProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("December 2026");
    const dayLink = screen.getByRole("link", { name: "Thursday, Dec 10" });
    expect(dayLink).toHaveAttribute("href", "/?date=2026-12-10");
    const cell = dayLink.parentElement!;
    expect(within(cell).getByRole("button", { name: "Exam 3" })).toBeInTheDocument();
    expect(within(cell).queryByText("Exam 4")).toBeNull();
    expect(within(cell).getByText("2 more")).toBeInTheDocument();
  });
});

describe("Week's tray", () => {
  const task = (n: number, title: string, estimateMinutes: number | null = null) =>
    makeTask({
      id: TaskIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`),
      title,
      estimateMinutes,
    });

  it("shows a chip per task that needs a time", () => {
    renderWeek(TODAY, undefined, [task(1, "Buy groceries", 30), task(2, "Write essay")]);
    expect(screen.getByText("Needs a time, drag onto a day:")).toBeInTheDocument();
    const chip = screen.getByRole("button", { name: "Buy groceries, 30 min" });
    expect(chip).toHaveTextContent("Buy groceries30 min");
    expect(screen.getByRole("button", { name: "Write essay, 1h" })).toBeInTheDocument();
  });

  it("past six chips, +N more opens the Inbox", () => {
    renderWeek(
      TODAY,
      undefined,
      Array.from({ length: 8 }, (_, i) => task(i + 1, `Task ${i + 1}`)),
    );
    expect(screen.getByRole("button", { name: "Task 6, 1h" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Task 7, 1h" })).toBeNull();
    expect(screen.getByRole("link", { name: "+2 more" })).toHaveAttribute("href", "/inbox");
  });

  it("says so when the Inbox is empty", () => {
    renderWeek(TODAY);
    expect(screen.getByText("Everything in your Inbox has a time.")).toBeInTheDocument();
  });

  it("a chip click opens its task card", () => {
    renderWeek(TODAY, undefined, [task(1, "Buy groceries", 30)]);
    fireEvent.click(screen.getByRole("button", { name: "Buy groceries, 30 min" }));
    expect(screen.getByRole("dialog", { name: "Edit task" })).toBeInTheDocument();
  });
});
