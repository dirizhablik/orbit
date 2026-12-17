import { describe, expect, it } from "vitest";
import {
  EventPatchSchema,
  MeetingLinkSchema,
  NewEventInputSchema,
  UndoSchema,
  type EventTiming,
} from "@/modules/events/domain";

const ID = "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b";
const AREA = "1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b";
const timing: EventTiming = {
  kind: "timed",
  start: "2026-12-08T14:00:00.000Z",
  end: "2026-12-08T15:00:00.000Z",
  timeZone: "America/New_York",
} as EventTiming;

describe("MeetingLinkSchema", () => {
  it.each(["https://meet.google.com/x", "HTTP://a.b"])("accepts %s", (v) => {
    expect(MeetingLinkSchema.safeParse(v).success).toBe(true);
  });
  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,x",
    "https://",
    "https://" + "a".repeat(2041),
  ])("refuses %s", (v) => {
    expect(MeetingLinkSchema.safeParse(v).success).toBe(false);
  });
});

describe("EventPatchSchema", () => {
  const ok = (v: unknown) => EventPatchSchema.safeParse(v);
  it("refuses an empty patch and a blank title", () => {
    expect(ok({}).success).toBe(false);
    expect(ok({ title: undefined }).success).toBe(false);
    expect(ok({ title: "  " }).success).toBe(false);
  });
  it("turns empty text into null", () => {
    expect(ok({ location: "" })).toMatchObject({ success: true, data: { location: null } });
    expect(ok({ meetingLink: " " })).toMatchObject({ success: true, data: { meetingLink: null } });
  });
  it("takes null to clear a field, as the card sends it", () => {
    const cleared = { location: null, meetingLink: null, notes: null };
    expect(ok(cleared)).toMatchObject({ success: true, data: cleared });
  });
  it("refuses long notes and unknown keys", () => {
    expect(ok({ notes: "x".repeat(10_001) }).success).toBe(false);
    expect(ok({ cancelled: true }).success).toBe(false);
  });
  it("refuses a script link", () => {
    expect(ok({ meetingLink: "javascript:alert(1)" }).success).toBe(false);
  });
  it("needs the end after the start", () => {
    const t = "2026-12-08T14:00:00.000Z";
    expect(ok({ timing: { kind: "timed", start: t, end: t } }).success).toBe(false);
    expect(
      ok({ timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-08" } }).success,
    ).toBe(false);
    expect(
      ok({ timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-09" } }).success,
    ).toBe(true);
  });
});

describe("NewEventInputSchema", () => {
  it("takes the card's new event: empty fields as null", () => {
    const input = {
      title: "Study block",
      timing: { kind: "timed", start: "2026-12-08T14:00:00.000Z", end: "2026-12-08T15:00:00.000Z" },
      lifeAreaId: null,
      location: null,
      meetingLink: null,
      notes: null,
      busy: true,
    };
    expect(NewEventInputSchema.safeParse(input)).toMatchObject({ success: true, data: input });
  });
});

describe("UndoSchema", () => {
  const event = {
    id: ID,
    timing,
    title: "Lunch",
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: AREA,
    alsoLifeAreaId: null,
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  };
  const cases = [
    { kind: "delete", eventId: ID },
    { kind: "patch", eventId: ID, fields: { title: "Old", timing, cancelled: false } },
    { kind: "restore", event, importId: null },
    {
      kind: "series",
      writes: [
        {
          op: "insert",
          row: { ...event, rule: null, recurringEventId: ID, originalStart: "2026-12-08" },
          importIds: ["google:cal:ext"],
        },
        { op: "update", id: ID, fields: { title: "Old", rule: null, originalStart: null } },
        { op: "delete", id: ID },
      ],
    },
  ];
  it.each(cases)("round-trips $kind", (undo) => {
    expect(UndoSchema.parse(undo)).toEqual(undo);
  });
  it("replays stored values as they are: long notes, empty location", () => {
    const stored = { notes: "x".repeat(10_001), location: "", title: " Lunch " };
    expect(UndoSchema.parse({ kind: "patch", eventId: ID, fields: stored })).toEqual({
      kind: "patch",
      eventId: ID,
      fields: stored,
    });
    const restore = { kind: "restore", event: { ...event, ...stored }, importId: null };
    expect(UndoSchema.parse(restore)).toEqual(restore);
  });
  it("refuses a patch whose only key is undefined, and a script link", () => {
    expect(
      UndoSchema.safeParse({ kind: "patch", eventId: ID, fields: { title: undefined } }).success,
    ).toBe(false);
    expect(
      UndoSchema.safeParse({
        kind: "patch",
        eventId: ID,
        fields: { meetingLink: "javascript:alert(1)" },
      }).success,
    ).toBe(false);
  });
  it("refuses a series write with an unknown key or an owner", () => {
    const series = (write: object) => UndoSchema.safeParse({ kind: "series", writes: [write] });
    expect(series({ op: "delete", id: ID, ownerId: ID }).success).toBe(false);
    expect(series({ op: "update", id: ID, fields: { ownerId: ID } }).success).toBe(false);
    const row = { ...event, rule: null, recurringEventId: null, originalStart: null };
    expect(series({ op: "insert", row }).success).toBe(true);
    expect(series({ op: "insert", row: { ...row, ownerId: ID } }).success).toBe(false);
  });
  it("refuses a restore that carries a rule", () => {
    const rule = { freq: "daily", interval: 1, end: { kind: "never" } };
    expect(
      UndoSchema.safeParse({ kind: "restore", event: { ...event, rule }, importId: null }).success,
    ).toBe(false);
  });
});
