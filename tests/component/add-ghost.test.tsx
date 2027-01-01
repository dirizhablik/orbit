import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { TodayView } from "@/components/calendar/today-view";
import { WeekView } from "@/components/calendar/week-view";
import { EditorProvider, useEditor, type AddProposal } from "@/components/editor/editor-provider";
import { addDays, type CalendarDay } from "@/modules/events/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday
const MONDAY = "2026-12-07" as LocalDate;
const AREA = "22222222-2222-4222-8222-222222222222";

const view = { today: DATE, now: Date.parse("2026-12-08T13:00:00Z"), asOf: 0, zone: NY };
const common = {
  ...view,
  areas: [{ id: AREA, name: "Health", color: "#12ab34" }] as never,
  timeFormat: "12h",
  windowNotes: { before: null, after: null },
  tasks: { needsTime: [], slots: {}, canvas: [], asOf: 0 },
} as const;

const proposal = (over: Partial<AddProposal> = {}): AddProposal => ({
  date: DATE,
  start: 600,
  end: 660,
  title: "Gym",
  lifeAreaId: null,
  overlaps: false,
  movedFrom: null,
  ...over,
});

const probe: { propose: (p: AddProposal | null) => void } = { propose: () => {} };
const propose = (p: AddProposal | null) => probe.propose(p);
function Probe() {
  const editor = useEditor();
  useEffect(() => {
    probe.propose = editor.propose;
  }, [editor.propose]);
  return null;
}

const day = (date: LocalDate): CalendarDay => ({ date, allDay: [], timed: [], due: [] });
const providerProps = { actions: {} as never };
const ghosts = () => document.querySelectorAll("[data-add-ghost]");

function renderToday() {
  return render(
    <EditorProvider {...providerProps}>
      <Probe />
      <TodayView date={DATE} day={day(DATE)} dueDays={[]} showDue={false} {...common} />
    </EditorProvider>,
  );
}
function renderWeek() {
  const days = Array.from({ length: 7 }, (_, i) => day(addDays(MONDAY, i)));
  return render(
    <EditorProvider {...providerProps}>
      <Probe />
      <WeekView start={MONDAY} days={days} {...common} />
    </EditorProvider>,
  );
}

describe("Add bar ghost", () => {
  it("Today draws one dashed ghost at the proposal's top and height, with its time", () => {
    renderToday();
    expect(ghosts()).toHaveLength(0);
    act(() => propose(proposal()));
    const el = ghosts()[0] as HTMLElement;
    expect(ghosts()).toHaveLength(1);
    expect(el).toHaveTextContent("Gym");
    expect(el).toHaveTextContent("10am to 11am");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el.className).toContain("pointer-events-none");
    expect(el.className).toContain("border-dashed");
    // 1 px a minute from the timeline's first hour.
    const first = Number(el.style.top.replace("px", ""));
    expect(el.style.height).toBe("60px");
    expect(first).toBeGreaterThan(0);
  });

  it("uses the area color, or the no-area color", () => {
    renderToday();
    act(() => propose(proposal({ lifeAreaId: AREA as never })));
    expect((ghosts()[0] as HTMLElement).style.getPropertyValue("--c")).toBe("#12ab34");
    act(() => propose(proposal()));
    expect((ghosts()[0] as HTMLElement).style.getPropertyValue("--c")).toBe("#8a8f99");
  });

  it("a moved event's ghost says where it moved from", () => {
    renderToday();
    act(() => propose(proposal({ movedFrom: "3pm" })));
    expect(ghosts()[0]).toHaveTextContent("moved from 3pm");
    act(() => propose(proposal()));
    expect(ghosts()[0]).not.toHaveTextContent("moved from");
  });

  it("a proposal for a day not shown draws nothing, and clearing removes the ghost", () => {
    renderToday();
    act(() => propose(proposal({ date: "2026-12-09" as LocalDate })));
    expect(ghosts()).toHaveLength(0);
    act(() => propose(proposal()));
    expect(ghosts()).toHaveLength(1);
    act(() => propose(null));
    expect(ghosts()).toHaveLength(0);
  });

  it("Week draws it in the matching column only", () => {
    renderWeek();
    act(() => propose(proposal({ date: "2026-12-09" as LocalDate })));
    expect(ghosts()).toHaveLength(1);
    const col = ghosts()[0]!.closest('[role="group"]')!;
    expect(col).toHaveAttribute("aria-label", "Wednesday, Dec 9");
    act(() => propose(proposal({ date: "2026-12-20" as LocalDate })));
    expect(ghosts()).toHaveLength(0);
  });

  it("no ghost left behind: cleared, then Today swapped for Week", () => {
    const { unmount } = renderToday();
    act(() => propose(proposal()));
    expect(ghosts()).toHaveLength(1);
    act(() => propose(null));
    unmount();
    renderWeek();
    expect(ghosts()).toHaveLength(0);
    expect(screen.queryByText("Gym")).toBeNull();
  });

  it("a drag in progress keeps its own ghost next to the proposal", () => {
    renderToday();
    act(() => propose(proposal()));
    const timeline = screen.getByRole("region", { name: "Timeline" }).lastElementChild!;
    fireEvent.pointerDown(timeline, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 50,
      clientY: 360,
    });
    fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 50, clientY: 420 });
    expect(document.querySelectorAll("[data-drag-ghost]")).toHaveLength(1);
    expect(ghosts()).toHaveLength(1);
  });
});
