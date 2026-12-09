import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { EditorProvider, type EditorActions } from "@/components/editor/editor-provider";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { makeArea } from "../unit/fixtures";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-07" as LocalDate;
const SCHOOL = "00000000-0000-4000-8000-000000000001" as LifeAreaId;
const AREAS = [makeArea({ id: SCHOOL, name: "School", color: "#3563d9" })];

const base = (over: Partial<CalendarItem>): CalendarItem => ({
  key: over.title ?? "x",
  kind: "event",
  title: "x",
  timing: { kind: "all_day", startDate: DATE, endDate: "2026-12-08" as LocalDate },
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
  meetingLink: null,
  ...over,
});
const empty = (date: LocalDate = DATE): CalendarDay => ({ date, allDay: [], timed: [], due: [] });

function renderToday(day: CalendarDay, dueItems: CalendarItem[] = []) {
  return render(
    <EditorProvider actions={{} as EditorActions}>
      <TodayView
        date={DATE}
        today={DATE}
        now={Date.now()}
        day={day}
        dueItems={dueItems}
        showDue={dueItems.length > 0}
        areas={AREAS}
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

describe("TodayView", () => {
  it('renders hour lines from 8am to 11pm and "Nothing planned." for an empty day', () => {
    renderToday(empty());
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).getByText("8am")).toBeInTheDocument();
    expect(within(timeline).getByText("11pm")).toBeInTheDocument();
    expect(within(timeline).queryByText("7am")).toBeNull();
    expect(screen.getByText("Nothing planned.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Monday, Dec 7");
  });

  it("an all-day event is in the all-day row, not on the timeline", () => {
    renderToday({ ...empty(), allDay: [base({ title: "Reading day" })] });
    const allDay = screen.getByRole("region", { name: "All day" });
    expect(within(allDay).getByRole("button", { name: /Reading day/ })).toBeInTheDocument();
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).queryByText("Reading day")).toBeNull();
    expect(screen.queryByText("Nothing planned.")).toBeNull();
  });

  it("the Due list marks a past item Overdue", () => {
    const due = (title: string, at: string, date: string, overdue: boolean) =>
      base({
        key: title,
        kind: "due",
        title,
        origin: { provider: "canvas", calendarName: "Canvas" },
        sourceColor: null,
        busy: false,
        overdue,
        timing: { kind: "due", at: at as Instant, date: date as LocalDate },
      });
    renderToday(empty(), [
      due("Algorithms reading quiz", "2026-12-05T04:59:00Z", "2026-12-04", true),
      due("Systems problem set", "2026-12-12T04:59:00Z", "2026-12-11", false),
    ]);
    const list = screen.getByRole("region", { name: "Due from Canvas" });
    const quiz = within(list).getByRole("button", { name: /Algorithms reading quiz/ });
    expect(quiz).toHaveTextContent("Overdue");
    expect(within(list).getByRole("button", { name: /Systems problem set/ })).toHaveTextContent(
      "Fri 11:59pm",
    );
  });

  it("clicking a block opens its card; Escape closes it and focus is back on the block", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderToday({
      ...empty(),
      timed: [
        base({
          title: "Linear Algebra final",
          lifeAreaId: SCHOOL,
          timing: {
            kind: "timed",
            start: "2026-12-07T19:00:00Z" as Instant,
            end: "2026-12-07T21:00:00Z" as Instant,
          },
        }),
      ],
    });
    expect(screen.getByText("2h planned")).toBeInTheDocument();
    const block = screen.getByRole("button", { name: "Linear Algebra final, 2pm to 4pm, School" });
    await user.click(block);
    const card = screen.getByRole("dialog", { name: "Edit event" });
    expect(card).toContainElement(document.activeElement as HTMLElement); // focus moves into it
    expect(within(card).getByLabelText("Title")).toHaveValue("Linear Algebra final");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(block).toHaveFocus();
  });

  it("shows the Now strip on today only", () => {
    renderToday(empty());
    expect(screen.getByText("Nothing else today.")).toBeInTheDocument();
  });
});
