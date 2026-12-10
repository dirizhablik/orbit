import { describe, expect, it } from "vitest";
import { meLead, statusLine } from "@/modules/insights/domain";

const base = {
  areaName: "School",
  thisWeek: 300,
  average: 300,
  fullWeeks: [300, 300, 300, 300, 300, 300, 300, 300],
  slipping: null,
  steady: null,
};

describe("statusLine", () => {
  it("slipping comes first", () => {
    expect(
      statusLine({
        ...base,
        slipping: { title: "Gym", days: 9, never: false },
        steady: { title: "X", weeks: 5 },
      }),
    ).toBe("Gym last happened 9 days ago.");
  });
  it("a slipping habit that never happened says so", () => {
    expect(statusLine({ ...base, slipping: { title: "Read", days: 6, never: true } })).toBe(
      "No Read in 6 days.",
    );
  });
  it("heaviest week in N weeks", () => {
    expect(
      statusLine({
        ...base,
        thisWeek: 900,
        average: 300,
        fullWeeks: [300, 900, 300, 300, 300, 300, 300, 300],
      }),
    ).toBe("Your heaviest School week in 6 weeks.");
  });
  it("says 8 when all eight are lighter", () => {
    expect(statusLine({ ...base, thisWeek: 900 })).toBe("Your heaviest School week in 8 weeks.");
  });
  it("skips heaviest when fewer than 2 weeks lighter", () => {
    expect(
      statusLine({ ...base, thisWeek: 900, fullWeeks: [300, 300, 300, 300, 300, 300, 900, 300] }),
    ).toBe("15h this week, 5h on average.");
  });
  it("nothing for N weeks", () => {
    expect(
      statusLine({
        ...base,
        areaName: "Guitar",
        thisWeek: 0,
        average: 100,
        fullWeeks: [60, 60, 60, 60, 60, 0, 0, 0],
      }),
    ).toBe("Nothing in Guitar for 3 weeks.");
  });
  it("nothing needs an earlier week with minutes", () => {
    expect(
      statusLine({ ...base, thisWeek: 0, average: 0, fullWeeks: [0, 0, 0, 0, 0, 0, 0, 0] }),
    ).toBeNull();
  });
  it("steady weeks", () => {
    expect(statusLine({ ...base, steady: { title: "Taekwondo", weeks: 6 } })).toBe(
      "6 steady weeks of Taekwondo.",
    );
    expect(statusLine({ ...base, steady: { title: "Taekwondo", weeks: 2 } })).toBe(
      "5h this week, about your usual.",
    );
  });
  it("about your usual, and the average line", () => {
    expect(statusLine(base)).toBe("5h this week, about your usual.");
    expect(statusLine({ ...base, thisWeek: 120, average: 300 })).toBe(
      "2h this week, 5h on average.",
    );
  });
  it("brand-new area is null", () => {
    expect(
      statusLine({ ...base, thisWeek: 0, average: 0, fullWeeks: Array(8).fill(0) }),
    ).toBeNull();
  });
});

describe("meLead", () => {
  const row = (name: string, thisWeek: number, average: number) => ({ name, thisWeek, average });
  it("names top two, steady and nothing", () => {
    expect(
      meLead([
        row("School", 1000, 500),
        row("Dance", 800, 100),
        row("Taekwondo", 300, 300),
        row("Gym", 0, 120),
        row("Friends", 0, 90),
      ]),
    ).toBe(
      "Mostly School and Dance this week. Taekwondo held steady. Gym and Friends got nothing.",
    );
  });
  it("one area", () => {
    expect(meLead([row("School", 600, 0)])).toBe("Mostly School this week.");
  });
  it("no hours", () => {
    expect(meLead([row("School", 0, 10)])).toBe("Nothing on your calendar this week yet.");
    expect(meLead([])).toBe("Nothing on your calendar this week yet.");
  });
});
