import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgendaList } from "@/components/agenda/agenda-list";
import type { AgendaDay, AgendaItem } from "@/modules/events/domain";
import type { Instant, LifeAreaId, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const ZONE = "America/New_York" as TimeZoneId;
const SCHOOL = "00000000-0000-4000-8000-000000000001" as LifeAreaId;
const AREAS = [{ id: SCHOOL, color: "#3563d9" }];

const item = (over: Partial<AgendaItem>): AgendaItem => ({
  key: over.title ?? "item",
  kind: "event",
  title: "Item",
  allDay: false,
  start: null,
  end: null,
  lifeAreaId: null,
  source: "google",
  ...over,
});

// buildAgenda's order: all-day, then timed by start (a timed due item counts as timed), then date-only due.
const DAY: AgendaDay = {
  date: "2026-12-07" as LocalDate,
  items: [
    item({ title: "Holiday", allDay: true }),
    item({
      title: "Lecture",
      start: "2026-12-07T14:00:00.000Z" as Instant, // 9:00 in New York
      end: "2026-12-07T15:00:00.000Z" as Instant,
      lifeAreaId: SCHOOL,
    }),
    item({
      title: "Problem Set 7",
      kind: "due",
      start: "2026-12-07T21:30:00.000Z" as Instant, // 16:30 in New York
      source: "canvas",
    }),
    item({ title: "Reading response", kind: "due", source: "canvas" }),
  ],
};

function rows() {
  return screen.getAllByRole("listitem").map((li) => li.textContent);
}

describe("AgendaList", () => {
  it("orders all-day, timed, then due", () => {
    render(<AgendaList connected days={[DAY]} areas={AREAS} timeFormat="12h" zone={ZONE} />);
    expect(rows()).toEqual([
      "All dayHolidayGoogle Calendar",
      "9:00 AMLectureGoogle Calendar",
      "Due 4:30 PMProblem Set 7Canvas",
      "DueReading responseCanvas",
    ]);
  });

  it("shows a grey dot when no area", () => {
    const { container } = render(
      <AgendaList connected days={[DAY]} areas={AREAS} timeFormat="12h" zone={ZONE} />,
    );
    const dots = container.querySelectorAll<HTMLElement>("[data-area-dot]");
    expect(dots[0]).toHaveClass("bg-faint");
    expect(dots[0]!.style.backgroundColor).toBe("");
    expect(dots[1]).not.toHaveClass("bg-faint");
    expect(dots[1]!.style.backgroundColor).toBe("rgb(53, 99, 217)");
  });

  it("uses 24h when the profile says so", () => {
    render(<AgendaList connected days={[DAY]} areas={AREAS} timeFormat="24h" zone={ZONE} />);
    expect(rows()[1]).toBe("09:00LectureGoogle Calendar");
    expect(rows()[2]).toBe("Due 16:30Problem Set 7Canvas");
  });

  it("shows the not-connected empty state with a link", () => {
    render(
      <AgendaList
        connected={false}
        days={[{ date: DAY.date, items: [] }]}
        areas={AREAS}
        timeFormat="12h"
        zone={ZONE}
      />,
    );
    const link = screen.getByRole("link", { name: "Settings" });
    expect(link).toHaveAttribute("href", "/settings/connections");
    expect(link.closest("p")).toHaveTextContent(
      "Connect your calendar in Settings to see your day here.",
    );
  });

  it("says when a connected day is empty", () => {
    render(
      <AgendaList
        connected
        days={[{ date: DAY.date, items: [] }]}
        areas={AREAS}
        timeFormat="12h"
        zone={ZONE}
      />,
    );
    expect(screen.getByText("Nothing on today.")).toBeInTheDocument();
  });

  it("groups a week by day with headings", () => {
    const next: AgendaDay = { date: "2026-12-08" as LocalDate, items: [] };
    render(<AgendaList connected days={[DAY, next]} areas={AREAS} timeFormat="12h" zone={ZONE} />);
    const monday = screen.getByRole("region", { name: "Mon, Dec 7" });
    expect(within(monday).getAllByRole("listitem")).toHaveLength(4);
    const tuesday = screen.getByRole("region", { name: "Tue, Dec 8" });
    expect(within(tuesday).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(tuesday).getByText("Nothing planned.")).toBeInTheDocument();
  });
});
