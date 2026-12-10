import { describe, expect, it } from "vitest";
import { overrideAfter } from "@/modules/basics/domain";

const none = null;
const skipped = { skipped: true, movedMinute: null };
const moved = { skipped: false, movedMinute: 795 };
const both = { skipped: true, movedMinute: 795 };

describe("overrideAfter", () => {
  it("skip keeps a moved minute", () => {
    expect(overrideAfter(none, { action: "skip" })).toEqual(skipped);
    expect(overrideAfter(moved, { action: "skip" })).toEqual(both);
  });

  it("move keeps a skip", () => {
    expect(overrideAfter(none, { action: "move", minute: 795 })).toEqual(moved);
    expect(overrideAfter(skipped, { action: "move", minute: 795 })).toEqual(both);
  });

  it("Ate it clears only the skip: a moved meal stays where the student put it", () => {
    expect(overrideAfter(both, { action: "eat" })).toEqual(moved);
    expect(overrideAfter(moved, { action: "eat" })).toEqual(moved);
    expect(overrideAfter(skipped, { action: "eat" })).toBeNull();
    expect(overrideAfter(none, { action: "eat" })).toBeNull();
  });

  it("Back to Orbit's time clears the moved minute and keeps a skip", () => {
    expect(overrideAfter(both, { action: "reset" })).toEqual(skipped);
    expect(overrideAfter(moved, { action: "reset" })).toBeNull();
  });
});
