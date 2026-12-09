import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/modules/shared/domain";
import { presetOf, repeatPresets, ruleWeekStart } from "@/modules/events/domain";

const d = (s: string) => s as LocalDate;
const labels = (start: string) => repeatPresets(d(start), "MO").map((p) => p.label);
const never = { kind: "never" } as const;

describe("repeatPresets", () => {
  it("2026-12-08 (a Tuesday) gives Google's list", () => {
    const presets = repeatPresets(d("2026-12-08"), "SU");
    expect(presets.map((p) => p.label)).toEqual([
      "Does not repeat",
      "Daily",
      "Weekly on Tuesday",
      "Monthly on the second Tuesday",
      "Monthly on day 8",
      "Annually on December 8",
      "Every weekday (Monday to Friday)",
    ]);
    expect(presets[0]).toMatchObject({ id: "none", rule: null });
    expect(presets[2]!.rule).toEqual({
      freq: "weekly",
      interval: 1,
      days: ["TU"],
      weekStart: "SU",
      end: never,
    });
    expect(presets[3]!.rule).toMatchObject({ on: { kind: "weekday", nth: 2, day: "TU" } });
    expect(presets[6]!.rule).toMatchObject({ days: ["MO", "TU", "WE", "TH", "FR"] });
  });

  it("a fifth weekday offers last instead", () => {
    const l = labels("2026-12-29");
    expect(l).toContain("Monthly on the last Tuesday");
    expect(l.filter((x) => x.includes("Tuesday") && x.startsWith("Monthly"))).toHaveLength(1);
    const p = repeatPresets(d("2026-12-29"), "MO").find((x) => x.id === "monthly-last");
    expect(p!.rule).toMatchObject({ on: { nth: -1, day: "TU" } });
  });

  it("a fourth weekday that is also the last offers both", () => {
    const l = labels("2026-11-26").filter((x) => x.startsWith("Monthly on the"));
    expect(l).toEqual(["Monthly on the fourth Thursday", "Monthly on the last Thursday"]);
    expect(labels("2026-12-24").filter((x) => x.startsWith("Monthly on the"))).toEqual([
      "Monthly on the fourth Thursday",
    ]);
  });

  it("month and year ends", () => {
    expect(labels("2026-01-31")).toEqual(
      expect.arrayContaining(["Monthly on day 31", "Annually on January 31"]),
    );
    expect(labels("2028-02-29")).toContain("Annually on February 29");
  });
});

describe("ruleWeekStart", () => {
  it("maps the profile setting", () => {
    expect(ruleWeekStart("monday")).toBe("MO");
    expect(ruleWeekStart("sunday")).toBe("SU");
  });
});

describe("presetOf", () => {
  const start = d("2026-12-08");
  it("maps each preset's rule back to its id, and null to none", () => {
    for (const p of repeatPresets(start, "MO")) expect(presetOf(p.rule, start)).toBe(p.id);
    expect(presetOf(null, start)).toBe("none");
  });
  it("maps everything else to custom", () => {
    const weekly = repeatPresets(start, "MO")[2]!.rule as Extract<
      NonNullable<ReturnType<typeof repeatPresets>[number]["rule"]>,
      { freq: "weekly" }
    >;
    expect(presetOf({ ...weekly, interval: 2 }, start)).toBe("custom");
    expect(presetOf({ ...weekly, end: { kind: "count", count: 3 } }, start)).toBe("custom");
    expect(presetOf({ ...weekly, days: ["TU", "TH"] }, start)).toBe("custom");
  });
  it("reads weekdays as a set", () => {
    const weekdays = repeatPresets(start, "MO")[6]!.rule!;
    expect(
      presetOf({ ...weekdays, days: ["FR", "MO", "TU", "WE", "TH"] } as typeof weekdays, start),
    ).toBe("weekdays");
  });
  it("ignores the week start at interval 1", () => {
    const weekly = repeatPresets(start, "MO")[2]!.rule!;
    expect(presetOf({ ...weekly, weekStart: "SU" } as typeof weekly, start)).toBe("weekly");
  });
});
