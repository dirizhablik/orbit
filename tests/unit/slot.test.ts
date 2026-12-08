import { describe, expect, it } from "vitest";
import { slotAt } from "@/components/calendar/slot";

describe("slotAt", () => {
  it("is the minute under the pointer, floored to the half hour and capped at 23:00", () => {
    expect(slotAt(0, 0)).toBe(0);
    expect(slotAt(95, 0)).toBe(90);
    expect(slotAt(1439, 0)).toBe(1380);
  });

  it("counts from the timeline's first minute", () => {
    expect(slotAt(167, 480)).toBe(630); // 10:47 → 10:30
  });
});
