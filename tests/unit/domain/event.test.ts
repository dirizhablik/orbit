import { describe, expect, it } from "vitest";
import {
  EventSourceSchema,
  EventTimingSchema,
  RecurrenceSchema,
  blocksTime,
  eventInstantRange,
} from "@/modules/events/domain";
import { zone } from "../fixtures";

describe("event timing", () => {
  it("requires timed events to end after they start", () => {
    const timing = {
      kind: "timed",
      start: "2026-03-08T15:00:00Z",
      end: "2026-03-08T14:00:00Z",
      timeZone: "America/New_York",
    };
    expect(EventTimingSchema.safeParse(timing).success).toBe(false);
  });

  it("keeps all-day events as local dates with an exclusive end", () => {
    const oneDay = { kind: "all_day", startDate: "2026-03-03", endDate: "2026-03-04" };
    expect(EventTimingSchema.safeParse(oneDay).success).toBe(true);
    expect(EventTimingSchema.safeParse({ ...oneDay, endDate: "2026-03-03" }).success).toBe(false);
  });

  it("does not accept instants for all-day events", () => {
    const mixed = { kind: "all_day", startDate: "2026-03-03T00:00:00Z", endDate: "2026-03-04" };
    expect(EventTimingSchema.safeParse(mixed).success).toBe(false);
  });

  it("resolves an all-day event in the viewer's zone, including across DST", () => {
    const timing = EventTimingSchema.parse({
      kind: "all_day",
      startDate: "2026-03-08",
      endDate: "2026-03-09",
    });
    const range = eventInstantRange(timing, zone("America/New_York"));
    expect(range).toEqual({
      start: "2026-03-08T05:00:00.000Z",
      end: "2026-03-09T04:00:00.000Z",
    });
    // The DST-start day is 23 hours long.
    expect((Date.parse(range.end) - Date.parse(range.start)) / 3_600_000).toBe(23);
  });
});

describe("recurrence and source", () => {
  it("accepts RFC 5545 recurrence lines and rejects arbitrary text", () => {
    expect(RecurrenceSchema.safeParse({ lines: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"] }).success).toBe(
      true,
    );
    expect(
      RecurrenceSchema.safeParse({ lines: ["EXDATE;TZID=America/New_York:20260316T090000"] })
        .success,
    ).toBe(true);
    expect(RecurrenceSchema.safeParse({ lines: ["every monday"] }).success).toBe(false);
    expect(RecurrenceSchema.safeParse({ lines: [] }).success).toBe(false);
  });

  it("requires provider identity for external events", () => {
    expect(EventSourceSchema.safeParse({ provider: "google" }).success).toBe(false);
    expect(EventSourceSchema.safeParse({ provider: "orbit" }).success).toBe(true);
  });

  it("blocks time only for busy or tentative, non-cancelled events", () => {
    expect(blocksTime({ availability: "busy", status: "confirmed" })).toBe(true);
    expect(blocksTime({ availability: "tentative", status: "tentative" })).toBe(true);
    expect(blocksTime({ availability: "free", status: "confirmed" })).toBe(false);
    expect(blocksTime({ availability: "busy", status: "cancelled" })).toBe(false);
  });
});
