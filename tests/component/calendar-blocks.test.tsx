import { useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { EventBlock } from "@/components/calendar/event-block";
import { EventPanel } from "@/components/calendar/event-panel";
import {
  EditorProvider,
  useEditor,
  type EditorActions,
  type Previews,
} from "@/components/editor/editor-provider";
import type { CalendarItem, PlacedBlock } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const ZONE = "America/New_York" as TimeZoneId;

const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: "event:1",
  kind: "event",
  title: "Study: Linear Algebra",
  timing: {
    kind: "timed",
    start: "2026-12-07T14:00:00.000Z" as Instant, // 9:00 New York
    end: "2026-12-07T17:30:00.000Z" as Instant, // 12:30
  },
  lifeAreaId: null,
  origin: { provider: "google", calendarName: "Classes" },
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
const block = (over: Partial<PlacedBlock> = {}): PlacedBlock => ({
  item: item(),
  startMinute: 540,
  endMinute: 750,
  left: 0,
  width: 1,
  titleRoom: 1,
  ...over,
});

const probe: { show: (p: Previews) => void } = { show: () => {} };
function Probe() {
  const { showPreviews } = useEditor();
  useEffect(() => {
    probe.show = showPreviews;
  }, [showPreviews]);
  return null;
}

function renderBlock(b = block(), { compact = false, pxPerMinute = 1, counts = true } = {}) {
  return render(
    <EditorProvider actions={{} as EditorActions}>
      <Probe />
      <div>
        <EventBlock
          block={b}
          start={480}
          pxPerMinute={pxPerMinute}
          compact={compact}
          counts={counts}
          color="#3563d9"
          areaName="School"
          timeFormat="12h"
          zone={ZONE}
          day={"2026-12-08" as LocalDate}
        />
      </div>
    </EditorProvider>,
  );
}
/** The positioned wrapper around a block's button. */
const placed = (name: RegExp) => screen.getByRole("button", { name }).parentElement;

describe("EventBlock", () => {
  it("a block an open answer moves or skips is struck through and faded; others are not", () => {
    renderBlock();
    const title = screen.getByText("Study: Linear Algebra");
    expect(title.className).not.toContain("line-through");
    expect(placed(/Study/)).not.toHaveAttribute("data-preview");
    act(() =>
      probe.show({ adds: [], leaving: [{ key: "event:other", date: "2026-12-07" as LocalDate }] }),
    );
    expect(title.className).not.toContain("line-through");
    act(() =>
      probe.show({ adds: [], leaving: [{ key: "event:1", date: "2026-12-07" as LocalDate }] }),
    );
    expect(title.className).toContain("line-through");
    expect(placed(/Study/)!.className).toContain("opacity-50");
    expect(placed(/Study/)).toHaveAttribute("data-preview");
  });

  it("an event that doesn't count draws lighter; one that counts has no marker", () => {
    const { unmount } = renderBlock(block(), { counts: false });
    expect(placed(/Study/)).toHaveAttribute("data-counts", "false");
    expect(placed(/Study/)).toHaveClass("opacity-60");
    unmount();
    renderBlock();
    expect(placed(/Study/)).not.toHaveAttribute("data-counts");
  });

  it("a block at 9:00–12:30 with start 480 sits at top 60 and height 208 (1px/min)", () => {
    renderBlock();
    expect(placed(/Study: Linear Algebra/)).toHaveStyle({ top: "60px", height: "208px" });
  });

  it("a done task's block shows a check and a muted, struck title", () => {
    const task = { id: "t" as never, done: true, blockStart: null, missed: false };
    renderBlock(block({ item: item({ title: "Buy groceries", task }) }));
    expect(screen.getByTestId("done-check")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Buy groceries, done, 9am to 12:30pm, School" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Buy groceries")).toHaveClass("line-through");
  });

  it("a task block not done has no check", () => {
    const task = { id: "t" as never, done: false, blockStart: null, missed: false };
    renderBlock(block({ item: item({ task }) }));
    expect(screen.queryByTestId("done-check")).toBeNull();
  });

  it("the block's accessible name has title, times and area", () => {
    renderBlock();
    expect(
      screen.getByRole("button", { name: "Study: Linear Algebra, 9am to 12:30pm, School" }),
    ).toBeInTheDocument();
  });

  it("a block placed at left 0.5, width 0.5 sits in the right half", () => {
    renderBlock(block({ left: 0.5, width: 0.5 }));
    expect(placed(/Study/)).toHaveStyle({
      left: "50%",
      width: "calc(50% - 2px)", // a 2px gap so side-by-side blocks don't touch
    });
  });

  it("a block alone in its column takes the full width", () => {
    renderBlock();
    expect(placed(/Study/)).toHaveStyle({
      left: "0%",
      width: "100%",
    });
  });

  it("a title with half its room covered stops at half the block", () => {
    renderBlock(block({ titleRoom: 0.5 }));
    expect(screen.getByText("Study: Linear Algebra")).toHaveStyle({ maxWidth: "50%" });
  });

  it("a Week block too short for two lines shows its start time beside the title", () => {
    // 65 minutes at 0.6px/min is 39px: one line, "9:15am Genetics".
    const short = item({
      title: "Genetics",
      timing: {
        kind: "timed",
        start: "2026-12-07T14:15:00.000Z" as Instant,
        end: "2026-12-07T15:20:00.000Z" as Instant,
      },
    });
    renderBlock(block({ item: short, startMinute: 555, endMinute: 620 }), {
      compact: true,
      pxPerMinute: 0.6,
    });
    expect(screen.getByRole("button", { name: /Genetics/ })).toHaveTextContent(/^9:15am Genetics$/);
  });

  it("a tall Week block shows the start time above the title", () => {
    renderBlock(block(), { compact: true, pxPerMinute: 0.6 });
    const button = screen.getByRole("button", { name: /Study/ });
    expect(button).toHaveTextContent(/^9amStudy: Linear Algebra$/);
  });

  it("a block with a meeting link and room for it shows Join beside the button", () => {
    renderBlock(block({ item: item({ meetingLink: "https://meet.example/abc" }) }));
    const join = screen.getByRole("link", { name: "Join Study: Linear Algebra" });
    expect(join).toHaveTextContent("Join");
    expect(join).toHaveAttribute("href", "https://meet.example/abc");
    expect(join).toHaveAttribute("target", "_blank");
    expect(join).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("button", { name: /Study/ })).not.toContainElement(join);
  });

  it("no Join on a block under 30px tall, or for a link that isn't http(s)", () => {
    // 45 minutes at 0.6px/min is 25px.
    renderBlock(
      block({ item: item({ meetingLink: "https://meet.example/abc" }), endMinute: 585 }),
      { compact: true, pxPerMinute: 0.6 },
    );
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    renderBlock(block({ item: item({ meetingLink: "javascript:alert(1)" }) }));
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("EventPanel", () => {
  it('the panel for a Google event says "Google Calendar · Classes" and has no "Change it there"', () => {
    render(<EventPanel item={item()} areaName="School" timeFormat="12h" zone={ZONE} />);
    expect(screen.getByText("Google Calendar · Classes")).toBeInTheDocument();
    expect(screen.queryByText(/Change it there/)).not.toBeInTheDocument();
    expect(screen.getByText("9am to 12:30pm")).toBeInTheDocument();
    expect(screen.getByText("Monday, Dec 7")).toBeInTheDocument();
  });

  it("the panel leaves out empty Location and Notes", () => {
    const { rerender } = render(
      <EventPanel item={item()} areaName={null} timeFormat="12h" zone={ZONE} />,
    );
    expect(screen.queryByText("Location")).toBeNull();
    expect(screen.queryByText("Notes")).toBeNull();
    rerender(
      <EventPanel
        item={item({ location: "Richards Hall 300", notes: "Bring a calculator" })}
        areaName={null}
        timeFormat="12h"
        zone={ZONE}
      />,
    );
    expect(screen.getByText("Richards Hall 300")).toBeInTheDocument();
    expect(screen.getByText("Bring a calculator")).toBeInTheDocument();
  });

  it("a Canvas due item says Canvas and its due time", () => {
    const due = item({
      kind: "due",
      title: "Problem set 6",
      origin: { provider: "canvas", calendarName: "Canvas" },
      timing: {
        kind: "due",
        at: "2026-12-12T04:59:00.000Z" as Instant,
        date: "2026-12-11" as LocalDate,
      },
    });
    render(<EventPanel item={due} areaName={null} timeFormat="24h" zone={ZONE} />);
    expect(screen.getByText("Canvas")).toBeInTheDocument();
    expect(screen.queryByText(/Change it there/)).not.toBeInTheDocument();
    expect(screen.getByText("Due 23:59")).toBeInTheDocument();
  });

  it("an Orbit-made event has no From line", () => {
    render(
      <EventPanel item={item({ origin: null })} areaName={null} timeFormat="12h" zone={ZONE} />,
    );
    expect(screen.queryByText("From")).not.toBeInTheDocument();
  });
});
