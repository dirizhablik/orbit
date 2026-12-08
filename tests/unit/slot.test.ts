import { describe, expect, it } from "vitest";
import { slotAt } from "@/components/calendar/slot";

describe("slotAt", () => {
  it("is the minute under the pointer, counted from the timeline's first minute", () => {
    expect(slotAt(0, 0)).toBe(0);
    expect(slotAt(95, 0)).toBe(95);
    expect(slotAt(167, 480)).toBe(647); // 10:47; newDraft rounds it to 10:30
    expect(slotAt(167, 480, 2)).toBe(563.5);
  });

  it("never falls above the first line (no 23:30 on the day before, no 7:30 on an 8:00 timeline)", () => {
    expect(slotAt(-30, 0)).toBe(0);
    expect(slotAt(-5, 480)).toBe(480);
  });
});
