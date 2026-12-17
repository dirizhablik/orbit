import { describe, expect, it } from "vitest";
import {
  AssistantRequestSchema,
  isQuestion,
  readQuestion,
  whenIsAllowed,
  type AssistantRequest,
} from "@/modules/assistant/domain";
import { LocalDateSchema, TimeZoneIdSchema } from "@/modules/shared/domain";

// Friday 2026-12-11, 10:00 in New York.
const input = {
  today: LocalDateSchema.parse("2026-12-11"),
  nowMinute: 600,
  zone: TimeZoneIdSchema.parse("America/New_York"),
};
const read = (q: string) => readQuestion(q, input);

describe("readQuestion", () => {
  it("reads free time with a mood", () => {
    expect(read("what should I do with my free time")).toMatchObject({
      intent: "free_time",
      mood: "any",
      when: null,
    });
    expect(read("I'm tired, what should I do tonight")).toMatchObject({
      intent: "free_time",
      mood: "low",
      when: { day: "2026-12-11", minute: 1080 },
    });
  });

  it("reads plan_day with the day", () => {
    expect(read("plan my day")).toMatchObject({
      intent: "plan_day",
      when: { day: "2026-12-11" },
    });
    expect(read("plan tomorrow")).toMatchObject({
      intent: "plan_day",
      when: { day: "2026-12-12" },
    });
  });

  it("reads the week recap", () => {
    expect(read("how is my week going")).toMatchObject({ intent: "week_recap", when: null });
    for (const q of [
      "How's my week?",
      "how was last week",
      "how did my week go",
      "week recap",
      "how am I doing",
    ]) {
      expect(read(q), q).toMatchObject({ intent: "week_recap" });
    }
  });

  it("a week that's free asks for ideas, not a recap", () => {
    for (const q of [
      "what should i do this week since im pretty free",
      "i have some time this week? What should i spend it on?",
    ]) {
      expect(read(q), q).toMatchObject({ intent: "free_time" });
    }
  });

  it("reads should_i with an event reference", () => {
    expect(read("can I go to the party saturday")).toMatchObject({
      intent: "should_i",
      eventRef: "the party",
      when: { day: "2026-12-12", minute: null },
    });
    expect(read("should I skip gym")).toMatchObject({ intent: "should_i", eventRef: "gym" });
  });

  it("reads fit_new with an activity and a count", () => {
    expect(read("could I start bouldering twice a week")).toMatchObject({
      intent: "fit_new",
      activity: "bouldering",
      timesPerWeek: 2,
    });
    expect(read("Could I start something new?")).toMatchObject({
      intent: "fit_new",
      activity: null,
      timesPerWeek: null,
    });
    expect(read("could I try climbing 3 times a week for 90 minutes")).toMatchObject({
      activity: "climbing",
      timesPerWeek: 3,
      minutes: 90,
    });
  });

  it("reads moods by whole word", () => {
    expect(read("what should I do with my free time to follow up")?.mood).toBe("any");
    expect(read("what should I do with my free time, I want to see friends")?.mood).toBe("social");
    expect(read("what should I do with my free time, I want to study")?.mood).toBe("focus");
  });

  it("keeps word endings and whole-word phrases", () => {
    const q = (t: string) => read(`I have free time, ${t}`)?.mood;
    expect(q("I'm studying")).toBe("focus");
    expect(q("feeling focused")).toBe("focus");
    expect(q("I want clubbing")).toBe("social");
    expect(q("let me go out")).toBe("social");
    expect(q("let me go outside")).toBe("any");
  });

  it("returns null when no intent matches, even with a day word", () => {
    expect(read("plan yesterday")).toBeNull();
  });

  it("returns null when no pattern fits", () => {
    expect(read("what's the capital of France")).toBeNull();
  });
});

describe("AssistantRequestSchema and whenIsAllowed", () => {
  const base: AssistantRequest = {
    intent: "plan_day",
    when: { day: LocalDateSchema.parse("2026-12-01"), minute: null },
    mood: null,
    activity: null,
    timesPerWeek: null,
    minutes: null,
    eventRef: null,
  };

  it("rejects an unknown intent", () => {
    expect(AssistantRequestSchema.safeParse({ ...base, intent: "dance" }).success).toBe(false);
    expect(AssistantRequestSchema.safeParse(base).success).toBe(true);
  });

  it("allows a past day only for week_recap", () => {
    expect(whenIsAllowed(base, input.today)).toBe(false);
    expect(whenIsAllowed({ ...base, intent: "week_recap" }, input.today)).toBe(true);
    expect(whenIsAllowed({ ...base, when: null }, input.today)).toBe(true);
    expect(whenIsAllowed({ ...base, when: { day: input.today, minute: null } }, input.today)).toBe(
      true,
    );
  });
});

describe("isQuestion", () => {
  it("tells questions from add-bar entries", () => {
    expect(isQuestion("can I go to the party?")).toBe(true);
    expect(isQuestion("plan my day?")).toBe(true);
    expect(isQuestion("dentist friday 3pm")).toBe(false);
    expect(isQuestion("buy milk")).toBe(false);
  });
});
