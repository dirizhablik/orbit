import { render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { MeView } from "@/components/me/me-view";
import type { Habit } from "@/modules/habits/domain";
import type { MeSummary } from "@/modules/insights/domain";
import type { Instant, LifeAreaId } from "@/modules/shared/domain";

const SCHOOL = "00000000-0000-4000-8000-0000000000a1" as LifeAreaId;
const GYM = "00000000-0000-4000-8000-0000000000a2" as LifeAreaId;

const habit = (title: string): Habit => ({
  id: "00000000-0000-4000-8000-0000000000b1" as Habit["id"],
  lifeAreaId: GYM,
  title,
  cadence: { kind: "per_week", times: 2 },
  counting: "events",
  keyword: null,
  active: true,
  createdAt: "2026-10-01T12:00:00.000Z" as Instant,
});

const full: MeSummary = {
  lead: "Mostly School and Gym this week.",
  bars: [
    { areaId: SCHOOL, name: "School", color: "#2e9e6a", thisWeek: 27 * 60, average: 19 * 60 },
    { areaId: GYM, name: "Gym", color: "#7a63d6", thisWeek: 90, average: 0 },
    { areaId: null, name: "No area", color: null, thisWeek: 30, average: 15 },
  ],
  trends: [
    {
      areaId: SCHOOL,
      name: "School",
      color: "#2e9e6a",
      weekly: [12, 14, 0, 9, 20, 18, 19, 21].map((h) => h * 60),
    },
  ],
  goals: [
    {
      habit: habit("Gym"),
      color: "#7a63d6",
      cadence: "Twice a week",
      squares: [false, true, true, false, true, false, true, true, null],
      streak: 2,
    },
  ],
  heat: [
    {
      areaId: SCHOOL,
      label: "School",
      color: "#2e9e6a",
      buckets: { morning: 300, afternoon: 100, evening: 100, night: 0 },
    },
    {
      areaId: null,
      label: "Tasks checked off",
      color: null,
      buckets: { morning: 1, afternoon: 3, evening: 0, night: 0 },
    },
  ],
  patterns: [
    {
      id: "time-of-day",
      text: "Most of your School happens in the morning.",
      evidence: "75% of 20 hours.",
      source: "From 8 weeks of your calendar",
      strength: 0.8,
    },
    {
      id: "finishing",
      text: "You finish tasks in the afternoon.",
      evidence: "",
      source: "From your tasks",
      strength: 0.6,
    },
  ],
  notCounted: [],
  enoughHistory: true,
};

const empty: MeSummary = {
  lead: "Nothing on your calendar this week yet.",
  bars: [],
  trends: [],
  goals: [],
  heat: [],
  patterns: [],
  notCounted: [],
  enoughHistory: false,
};

async function noAxeViolations(container: HTMLElement) {
  // jsdom has no layout, so contrast can't be measured here (e2e checks it).
  const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe("MeView", () => {
  it("leads with the week and bars each area against its usual week", () => {
    render(<MeView me={full} />);
    expect(screen.getByRole("heading", { name: "This week" })).toBeInTheDocument();
    expect(screen.getByText("Compared with your usual week")).toBeInTheDocument();
    expect(screen.getByText("Mostly School and Gym this week.")).toBeInTheDocument();
    expect(screen.getByText("School: 27h this week, usual 19h")).toBeInTheDocument();
    expect(screen.getByText("Gym: 1.5h this week, usual 0h")).toBeInTheDocument();
    expect(screen.getByText("No area: 30m this week, usual 15m")).toBeInTheDocument();
  });

  it("shows switched-off areas as one quiet line under the bars, and no line when none", () => {
    const { rerender } = render(<MeView me={full} />);
    expect(screen.queryByText(/Not counted/)).not.toBeInTheDocument();
    rerender(<MeView me={{ ...full, notCounted: [{ name: "Sleep", minutes: 3360 }] }} />);
    expect(screen.getByText("Not counted: Sleep 56h")).toHaveClass("text-muted-foreground");
    const two = [
      { name: "Sleep", minutes: 3360 },
      { name: "Commute", minutes: 300 },
    ];
    rerender(<MeView me={{ ...full, notCounted: two }} />);
    expect(screen.getByText("Not counted: Sleep 56h, Commute 5h")).toBeInTheDocument();
  });

  it("gives each trend line its weekly hours as text", () => {
    const { container } = render(<MeView me={full} />);
    expect(screen.getByRole("heading", { name: "Last 8 weeks" })).toBeInTheDocument();
    expect(
      screen.getByText("School, last 8 weeks: 12h, 14h, 0h, 9h, 20h, 18h, 19h, 21h"),
    ).toBeInTheDocument();
    for (const svg of container.querySelectorAll("svg")) {
      expect(svg).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("shows each goal's weeks met and streak", () => {
    render(<MeView me={full} />);
    expect(screen.getByRole("heading", { name: "Goals" })).toBeInTheDocument();
    expect(screen.getByText("Each square is a week")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Gym: met 5 of the last 8 weeks, streak 2" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Twice a week")).toBeInTheDocument();
  });

  it("gives the heatmap a hidden table with the four buckets and each row's shares", () => {
    render(<MeView me={full} />);
    expect(screen.getByRole("heading", { name: "When you do things" })).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Row", "Morning", "Afternoon", "Evening", "Night"]);
    const school = within(table).getByRole("row", { name: /^School/ });
    expect(
      within(school)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["60%", "20%", "20%", "0%"]);
    expect(within(table).getByRole("rowheader", { name: "Tasks checked off" })).toBeInTheDocument();
  });

  it("keys heatmap rows by area, so two areas with the same name both show", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const archived = { ...full.heat[0]!, areaId: GYM };
    render(<MeView me={{ ...full, heat: [full.heat[0]!, archived] }} />);
    expect(screen.getAllByRole("rowheader", { name: "School" })).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("draws a 0% heatmap cell on a muted fill, so it still shows", () => {
    const { container } = render(<MeView me={full} />);
    const empty = [...container.querySelectorAll('[data-share="0"]')];
    expect(empty).toHaveLength(3); // School at night; tasks in the evening and at night
    for (const cell of empty) expect(cell).toHaveClass("bg-muted");
  });

  it("lists patterns with their evidence and source, and no evidence line when it's empty", () => {
    render(<MeView me={full} />);
    expect(screen.getByText("What Orbit noticed in your last 8 weeks")).toBeInTheDocument();
    const items = within(screen.getByRole("list", { name: "Patterns" })).getAllByRole("listitem");
    expect(items.map((li) => [...li.children].map((c) => c.textContent))).toEqual([
      [
        "Most of your School happens in the morning.",
        "75% of 20 hours.",
        "From 8 weeks of your calendar",
      ],
      ["You finish tasks in the afternoon.", "From your tasks"],
    ]);
  });

  it("renders a brand-new user without empty charts", () => {
    const { container } = render(<MeView me={empty} />);
    expect(screen.getByText("Nothing on your calendar this week yet.")).toBeInTheDocument();
    expect(screen.getByText("Patterns appear after 2 weeks of your calendar.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Goals" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Last 8 weeks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).not.toMatch(/NaN|steady weeks/);
  });

  it("has no axe violations, full or empty", async () => {
    const { container, rerender } = render(<MeView me={full} />);
    await noAxeViolations(container);
    rerender(<MeView me={empty} />);
    await noAxeViolations(container);
  });
});
