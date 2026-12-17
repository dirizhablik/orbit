import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NowLine } from "@/components/calendar/now-line";
import { NowStrip } from "@/components/calendar/now-strip";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const TODAY = "2026-12-07" as LocalDate;

const block = (title: string, start: string, end: string): CalendarItem => ({
  key: title,
  kind: "event",
  title,
  timing: { kind: "timed", start: start as Instant, end: end as Instant },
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
  alsoLifeAreaId: null,
  areaGuess: null,
  meetingLink: null,
});
const day: CalendarDay = {
  date: TODAY,
  allDay: [],
  timed: [
    block("Study", "2026-12-07T14:00:00Z", "2026-12-07T17:30:00Z"), // 9–12:30
    block("Final", "2026-12-07T19:00:00Z", "2026-12-07T21:00:00Z"), // 2–4pm
  ],
  due: [],
};

const realTz = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "America/Chicago"; // the laptop's zone differs from the profile's
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = realTz;
});

describe("NowLine", () => {
  it("uses the profile zone: 15:20 UTC is 10:20 in New York (top 140 from 08:00)", () => {
    vi.setSystemTime(new Date("2026-12-07T15:20:00Z"));
    render(<NowLine start={480} pxPerMinute={1} zone={NY} date={TODAY} timeFormat="12h" />);
    const line = screen.getByTestId("now-line");
    expect(line).toHaveStyle({ top: "140px" });
    expect(line).toHaveTextContent("10:20am");
  });

  it("renders nothing on another day", () => {
    vi.setSystemTime(new Date("2026-12-07T15:20:00Z"));
    render(
      <NowLine
        start={480}
        pxPerMinute={1}
        zone={NY}
        date={"2026-12-08" as LocalDate}
        timeFormat="12h"
      />,
    );
    expect(screen.queryByTestId("now-line")).toBeNull();
  });
});

describe("NowStrip", () => {
  it("inside a block shows its title and the time left", () => {
    vi.setSystemTime(new Date("2026-12-07T16:20:00Z")); // 11:20
    render(<NowStrip day={day} zone={NY} timeFormat="12h" />);
    expect(screen.getByText("Study")).toBeInTheDocument();
    expect(screen.getByText("1h 10m left")).toBeInTheDocument();
    expect(screen.getByText(/Then/)).toHaveTextContent("Then Final at 2pm.");
  });

  it('says "Free until 2pm" between blocks and "Nothing else today." after the last', () => {
    vi.setSystemTime(new Date("2026-12-07T18:00:00Z")); // 1pm
    const { unmount } = render(<NowStrip day={day} zone={NY} timeFormat="12h" />);
    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("until 2pm")).toBeInTheDocument();
    unmount();

    vi.setSystemTime(new Date("2026-12-07T22:00:00Z")); // 5pm
    render(<NowStrip day={day} zone={NY} timeFormat="12h" />);
    expect(screen.getByText("Nothing else today.")).toBeInTheDocument();
  });
});

describe("server and browser clocks", () => {
  it("hydrates without a mismatch when the browser's minute is later than the server's", async () => {
    const { renderToString } = await import("react-dom/server");
    const { hydrateRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const { NowProvider } = await import("@/components/calendar/use-now");
    const serverNow = Date.parse("2026-12-07T15:20:30Z");
    const ui = (
      <NowProvider now={serverNow}>
        <NowStrip day={day} zone={NY} timeFormat="12h" />
        <div className="relative">
          <NowLine start={480} pxPerMinute={1} zone={NY} date={TODAY} timeFormat="12h" />
        </div>
      </NowProvider>
    );
    vi.setSystemTime(serverNow);
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    document.body.append(container);

    vi.setSystemTime(serverNow + 61_000); // the browser hydrates a minute later
    const errors: unknown[] = [];
    await act(async () => {
      hydrateRoot(container, ui, { onRecoverableError: (error) => errors.push(error) });
    });
    expect(errors).toEqual([]);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(container.textContent).toContain("10:21am"); // then it catches up to the browser clock
    container.remove();
  });
});
