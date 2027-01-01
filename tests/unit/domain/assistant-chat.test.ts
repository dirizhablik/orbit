import { describe, expect, it } from "vitest";
import { SavedAnswerSchema } from "@/modules/assistant/domain";

const plan = (name: string | null) => ({
  name,
  cards: [{ label: "Gym at 6", detail: null }],
  misfits: [{ title: "Essay", why: "no room" }],
});
const answer = (plans: ReturnType<typeof plan>[]) => ({
  ai: true,
  lines: ["Here you go"],
  note: null,
  asks: false,
  plans,
});

describe("SavedAnswerSchema", () => {
  it("accepts a one-plan and a three-plan answer", () => {
    expect(SavedAnswerSchema.safeParse(answer([plan(null)])).success).toBe(true);
    expect(SavedAnswerSchema.safeParse(answer([plan("A"), plan("B"), plan("C")])).success).toBe(
      true,
    );
  });

  it("refuses four plans, no plans and a 41-character name", () => {
    expect(SavedAnswerSchema.safeParse(answer([1, 2, 3, 4].map(() => plan("A")))).success).toBe(
      false,
    );
    expect(SavedAnswerSchema.safeParse(answer([])).success).toBe(false);
    expect(SavedAnswerSchema.safeParse(answer([plan("x".repeat(41))])).success).toBe(false);
  });
});
