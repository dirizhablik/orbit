import { describe, expect, it } from "vitest";
import { aiHistory, SavedAnswerSchema, type ChatTurn } from "@/modules/assistant/domain";
import { wallTimeToInstant } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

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

// Sunday 2027-03-21 noon in New York; a week before, the clocks went forward (2027-03-14).
const NOW = wallTimeToInstant("2027-03-21" as LocalDate, 12 * 60, "America/New_York" as TimeZoneId);
const ago = (ms: number) =>
  new Date(Date.parse(NOW) - ms).toISOString().replace(".000", "") as Instant;
const MIN = 60_000;
const DAY = 86_400_000;
const turn = (i: number, age: number, over: Partial<ChatTurn["answer"]> = {}): ChatTurn => ({
  id: `t${i}`,
  question: `q${i}`,
  answer: { ...answer([plan(null)]), lines: [`a${i}`], ...over },
  createdAt: ago(age),
});

describe("aiHistory", () => {
  it("leaves out a turn 7 days and 1 minute old and keeps one 6 days old", () => {
    const out = aiHistory([turn(1, 7 * DAY + MIN), turn(2, 6 * DAY)], NOW);
    expect(out.map((m) => m.text)).toEqual(["q2", "a2"]);
  });

  it("sends a built-in answer as a stand-in, never its text", () => {
    const out = aiHistory([turn(1, DAY, { ai: false, lines: ["Slipping: Sam"] })], NOW);
    expect(out).toEqual([
      { who: "you", text: "q1" },
      { who: "orbit", text: "(Orbit's built-in answer)" },
    ]);
  });

  it("keeps the newest 20 messages, oldest first, whatever the order given", () => {
    const turns = Array.from({ length: 12 }, (_, i) => turn(i, (12 - i) * MIN));
    const out = aiHistory([...turns].reverse(), NOW);
    expect(out).toHaveLength(20);
    expect(out[0]).toEqual({ who: "you", text: "q2" });
    expect(out[19]).toEqual({ who: "orbit", text: "a11" });
  });

  it("cuts an AI answer to 2000 characters and skips empty texts", () => {
    const out = aiHistory(
      [turn(1, MIN, { lines: ["x".repeat(2500)] }), turn(2, 2 * MIN, { lines: [] })],
      NOW,
    );
    expect(out.map((m) => m.text)).toEqual(["q2", "q1", "x".repeat(2000)]);
  });
});
