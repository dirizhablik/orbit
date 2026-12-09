import { describe, expect, it } from "vitest";
import { AddDraftSchema, isQuestion, readAddText } from "@/modules/tasks/domain";
import { LifeAreaIdSchema } from "@/modules/shared/domain";
import { instant, makeArea, zone } from "../fixtures";

const NY = zone("America/New_York");
// Wednesday 2026-12-09, 3pm in New York.
const ctx = { now: instant("2026-12-09T20:00:00Z"), zone: NY, areas: [] };
const read = (text: string) => readAddText(text, ctx);

describe("readAddText", () => {
  it.each<[string, Record<string, unknown>]>([
    ["gym on sunday", { title: "Gym", day: "2026-12-13", minute: null, minutes: 60 }],
    ["gym sunday 10am 1h", { title: "Gym", day: "2026-12-13", minute: 600, minutes: 60 }],
    ["call mom", { title: "Call mom", day: null, minute: null, minutes: 30 }],
    ["study at 7", { title: "Study", day: "2026-12-09", minute: 1140 }],
    ["study at 2", { day: "2026-12-10", minute: 840 }],
    ["study at 9", { day: "2026-12-10", minute: 540 }],
    ["study at 12", { day: "2026-12-10", minute: 720 }],
    ["practice 7-9pm", { title: "Practice", day: "2026-12-09", minute: 1140, minutes: 120 }],
    ["practice 7pm-9pm", { title: "Practice", minute: 1140, minutes: 120 }],
    ["practice from 7 to 9pm", { title: "Practice", minute: 1140, minutes: 120 }],
    ["lunch noon", { title: "Lunch", minute: 720 }],
    ["party midnight", { title: "Party", day: "2026-12-09", minute: 1440 }],
    ["read tonight", { title: "Read", day: "2026-12-09", minute: null, searchFrom: 1080 }],
    ["read tonight 9", { title: "Read", day: "2026-12-09", minute: 1260 }],
    ["dentist wednesday 4pm", { day: "2026-12-09", minute: 960 }],
    ["dentist wednesday 2pm", { day: "2026-12-16", minute: 840 }],
    ["dentist 10:30pm", { day: "2026-12-09", minute: 1350 }],
    ["gym next sunday", { title: "Gym", day: "2026-12-20" }],
    ["gym next thursday", { day: "2026-12-17" }],
    ["gym next wednesday", { day: "2026-12-16" }],
    ["gym thurs", { day: "2026-12-10" }],
    ["gym sun", { day: "2026-12-13" }],
    ["exam dec 14", { title: "Exam", day: "2026-12-14" }],
    ["exam dec 1", { day: "2027-12-01" }],
    ["exam 12/14", { title: "Exam", day: "2026-12-14" }],
    ["exam december 14 3pm", { title: "Exam", day: "2026-12-14", minute: 900 }],
    ["1.5h piano", { title: "Piano", minutes: 90 }],
    ["piano 90 min", { title: "Piano", minutes: 90 }],
    ["piano for 2 hours", { title: "Piano", minutes: 120 }],
    ["piano 45m", { minutes: 45 }],
    ["piano 10m", { minutes: 15 }],
    ["piano 12h", { minutes: 480 }],
    ["tomorrow 3pm", { title: "Tomorrow 3pm", day: "2026-12-10", minute: 900 }],
    ["every monday yoga", { title: "Every monday yoga", day: null }],
    ["party 12am", { title: "Party", day: "2026-12-09", minute: 1440 }],
    ["party sunday 12am", { day: "2026-12-13", minute: 1440 }],
    ["read at 9 tonight", { title: "Read", day: "2026-12-09", minute: 1260 }],
    ["essay due fri by 5pm", { title: "Essay", day: null, minute: null }],
    ["gym tonight 8pm-10pm", { title: "Gym", day: "2026-12-09", minute: 1200, minutes: 120 }],
    ["tonight 7-9pm study", { title: "Study", day: "2026-12-09", minute: 1140, minutes: 120 }],
    ["gym tonight 10pm-11pm", { title: "Gym", day: "2026-12-09", minute: 1320, minutes: 60 }],
    ["party tonight at 9", { title: "Party", day: "2026-12-09", minute: 1260 }],
    ["tonight 9:30 movie", { title: "Movie", day: "2026-12-09", minute: 1290 }],
    ["gym 7am-9", { title: "Gym", day: "2026-12-10", minute: 420, minutes: 120 }],
    // A number before "tonight" stays in the title: "chapter 9 tonight" is not 9pm.
    ["dinner 7 tonight", { title: "Dinner 7", day: "2026-12-09", minute: null, searchFrom: 1080 }],
    [
      "read chapter 9 tonight",
      { title: "Read chapter 9", day: "2026-12-09", minute: null, searchFrom: 1080 },
    ],
    ["week 3 tonight", { title: "Week 3", day: "2026-12-09", minute: null, searchFrom: 1080 }],
    ["read 1/2h", { title: "Read 1/2h", day: null, minute: null, minutes: 60 }],
    ["gym this sunday", { title: "Gym", day: "2026-12-13" }],
  ])("%s", (text, expected) => {
    expect(read(text)).toMatchObject(expected);
  });

  it("reads a due date, and an instant when a time follows", () => {
    expect(read("essay due friday")).toMatchObject({
      title: "Essay",
      day: null,
      due: { kind: "date", date: "2026-12-11", timeZone: NY },
    });
    expect(read("essay due friday 5pm")).toMatchObject({
      title: "Essay",
      day: null,
      due: { kind: "instant", at: "2026-12-11T22:00:00Z" },
    });
    expect(read("essay due dec 18")).toMatchObject({
      due: { kind: "date", date: "2026-12-18" },
    });
    expect(read("essay due fri by 5pm").due).toEqual({
      kind: "instant",
      at: "2026-12-11T22:00:00Z",
    });
    expect(read("due friday 12am").due).toEqual(read("due friday midnight").due);
    expect(read("due friday midnight").due).toEqual({
      kind: "instant",
      at: "2026-12-12T05:00:00Z",
    });
    expect(read("due wednesday").due).toEqual({ kind: "date", date: "2026-12-09", timeZone: NY });
  });

  it("reads a schedule day and a due in the same text", () => {
    expect(read("study for chem tomorrow 3pm due friday")).toMatchObject({
      title: "Study for chem",
      day: "2026-12-10",
      minute: 900,
      due: { kind: "date", date: "2026-12-11" },
    });
  });

  it("keeps a readable title when every word was read", () => {
    expect(read("due friday").title).toBe("Due friday");
    expect(read("  tomorrow 3pm ").title).toBe("Tomorrow 3pm");
  });

  it.each(["gym 1", "gym at", "gym 10:7", "12/", "dec", "gym at 10:7", "exam feb 30"])(
    "leaves half-typed %s in the title",
    (text) => {
      const draft = read(text);
      expect(draft).toMatchObject({ day: null, minute: null, due: null });
      expect(draft.title).toBe(text.charAt(0).toUpperCase() + text.slice(1));
    },
  );

  it("records the words it cut", () => {
    expect(read("gym sunday 10am 1h due friday").matched).toEqual({
      day: "sunday",
      time: "10am",
      length: "1h",
      due: "due friday",
    });
  });

  it("picks an area from the title", () => {
    const gym = makeArea({
      id: LifeAreaIdSchema.parse("7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f"),
      kind: "fitness",
    });
    expect(readAddText("gym sunday", { ...ctx, areas: [gym] }).lifeAreaId).toBe(gym.id);
  });

  it("produces drafts the schema accepts", () => {
    for (const text of ["party midnight", "essay due friday 5pm", "read tonight", "call mom"]) {
      expect(AddDraftSchema.parse(read(text))).toEqual(read(text));
    }
  });

  it("flags questions", () => {
    expect(read("what should I do tonight?").question).toBe(true);
    for (const text of [
      "what should I do tonight?",
      "can I fit gym in",
      "free time this week",
      "do I have class tomorrow?",
    ]) {
      expect(isQuestion(text)).toBe(true);
    }
    for (const text of ["do laundry sunday", "will's birthday dinner fri", "when2meet setup"]) {
      expect(isQuestion(text)).toBe(false);
    }
    expect(read("do laundry sunday").question).toBe(false);
  });
});

describe("readAddText across time", () => {
  const at = (now: string, text: string, tz = NY) =>
    readAddText(text, { now: instant(now), zone: tz, areas: [] });

  it("rolls tomorrow into the next year", () => {
    expect(at("2026-12-31T20:00:00Z", "tomorrow").day).toBe("2027-01-01");
  });

  it("reads days and times across the spring-forward day", () => {
    expect(at("2026-03-07T20:00:00Z", "gym sunday").day).toBe("2026-03-08");
    expect(at("2026-03-07T20:00:00Z", "gym sunday 10am")).toMatchObject({
      day: "2026-03-08",
      minute: 600,
    });
  });

  it("reads days and times across the fall-back day", () => {
    expect(at("2026-10-31T19:00:00Z", "gym sunday").day).toBe("2026-11-01");
    expect(at("2026-10-31T19:00:00Z", "gym sunday 10am")).toMatchObject({
      day: "2026-11-01",
      minute: 600,
    });
  });

  it("uses the profile zone, not the machine's", () => {
    // Thursday 5am in Tokyo.
    expect(at("2026-12-09T20:00:00Z", "tomorrow", zone("Asia/Tokyo")).day).toBe("2026-12-11");
    expect(at("2026-12-09T20:00:00Z", "gym at 7", zone("Asia/Tokyo")).day).toBe("2026-12-10");
  });

  it("reads a bare hour before tonight as evening", () => {
    // Wednesday 7am in New York.
    expect(at("2026-12-09T12:00:00Z", "dinner at 8 tonight")).toMatchObject({
      title: "Dinner",
      day: "2026-12-09",
      minute: 1200,
    });
  });

  it("reads next sunday across a month end", () => {
    // Monday 2026-12-28, 10am in New York.
    expect(at("2026-12-28T15:00:00Z", "gym next sunday").day).toBe("2027-01-10");
  });
});
