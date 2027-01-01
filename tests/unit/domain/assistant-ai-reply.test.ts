import { describe, expect, it } from "vitest";
import { AiReplySchema, plansOf } from "@/modules/assistant/domain";

const parse = (over: Record<string, unknown>) =>
  AiReplySchema.parse({ message: "Hi", proposals: ["top"], ...over });

describe("plansOf", () => {
  it("without plans, the top-level proposals", () => {
    expect(plansOf(parse({}))).toEqual([{ name: null, proposals: ["top"] }]);
  });

  it("two valid plans are both kept, with their names", () => {
    const plans = [
      { name: "A", proposals: [1] },
      { name: "B", proposals: [2] },
    ];
    expect(plansOf(parse({ plans }))).toEqual(plans);
  });

  it("one valid plan is its proposals, unnamed", () => {
    expect(plansOf(parse({ plans: [{ name: "A", proposals: [1] }] }))).toEqual([
      { name: null, proposals: [1] },
    ]);
  });

  it("keeps the first three of four", () => {
    const plans = ["A", "B", "C", "D"].map((name) => ({ name, proposals: [] }));
    expect(plansOf(parse({ plans })).map((p) => p.name)).toEqual(["A", "B", "C"]);
  });

  it("cuts a name to 40 characters", () => {
    const plans = [
      { name: "x".repeat(60), proposals: [] },
      { name: "B", proposals: [] },
    ];
    expect(plansOf(parse({ plans }))[0]!.name).toBe("x".repeat(40));
  });

  it("plans that aren't a list still parse, and fall back to the top level", () => {
    expect(plansOf(parse({ plans: "x" }))).toEqual([{ name: null, proposals: ["top"] }]);
  });

  it("invalid plans are dropped; one left is unnamed", () => {
    const plans = [{ name: "A", proposals: [] }, 7, { name: "", proposals: [] }];
    expect(plansOf(parse({ plans }))).toEqual([{ name: null, proposals: [] }]);
  });
});
