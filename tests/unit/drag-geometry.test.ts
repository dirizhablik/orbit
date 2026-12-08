import { describe, expect, it } from "vitest";
import {
  createRange,
  minuteAtY,
  movedStart,
  movedTiming,
  resizedEnd,
  resizedTiming,
  snap,
} from "@/components/calendar/drag-geometry";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;
const timed = (start: string, end: string) => ({
  kind: "timed" as const,
  start: at(start),
  end: at(end),
});

describe("minute math", () => {
  it("snaps to 15 minutes", () => {
    expect([7, 8, 22, 23].map(snap)).toEqual([0, 15, 15, 30]);
  });

  it("minuteAtY is clamped to the timeline", () => {
    expect(minuteAtY(90, 480, 1)).toBe(570);
    expect(minuteAtY(54, 480, 0.6)).toBe(570);
    expect(minuteAtY(-10, 480, 1)).toBe(480);
    expect(minuteAtY(2000, 480, 1)).toBe(1440);
  });

  it("createRange snaps, swaps, clamps and keeps 15 minutes", () => {
    expect(createRange(600, 675, 480)).toEqual({ start: 600, end: 675 });
    expect(createRange(675, 600, 480)).toEqual({ start: 600, end: 675 });
    expect(createRange(600, 605, 480)).toEqual({ start: 600, end: 615 });
    expect(createRange(1439, 1439, 480)).toEqual({ start: 1425, end: 1440 });
    expect(createRange(400, 700, 480)).toEqual({ start: 480, end: 705 });
  });

  it("movedStart keeps the grab point and clamps", () => {
    expect(movedStart(700, 10, 480)).toBe(690);
    expect(movedStart(300, 0, 480)).toBe(480);
    expect(movedStart(1440, 0, 480)).toBe(1425);
  });

  it("resizedEnd keeps 15 minutes and stops at midnight", () => {
    expect(resizedEnd(1000, 600)).toBe(1005);
    expect(resizedEnd(605, 600)).toBe(615);
    expect(resizedEnd(1500, 600)).toBe(1440);
  });
});

describe("movedTiming", () => {
  const t = timed("2026-12-08T19:00:00Z", "2026-12-08T20:30:00Z");

  it("keeps the duration", () => {
    expect(movedTiming(t, d("2026-12-10"), 555, NY)).toEqual(
      timed("2026-12-10T14:15:00Z", "2026-12-10T15:45:00Z"),
    );
  });

  it("may end past midnight", () => {
    expect(movedTiming(t, d("2026-12-10"), 1425, NY).end).toBe("2026-12-11T06:15:00Z");
  });

  it("in fall-back's repeated hour, keeps the start's offset: no hour jump, and in place is a no-op", () => {
    const second = timed("2026-11-01T06:30:00Z", "2026-11-01T07:00:00Z"); // the second 1:30 (EST)
    expect(movedTiming(second, d("2026-11-01"), 90, NY)).toEqual(second);
    expect(movedTiming(second, d("2026-11-01"), 105, NY)).toEqual(
      timed("2026-11-01T06:45:00Z", "2026-11-01T07:15:00Z"),
    );
    const first = timed("2026-11-01T05:30:00Z", "2026-11-01T06:00:00Z"); // the first 1:30 (EDT)
    expect(movedTiming(first, d("2026-11-01"), 90, NY)).toEqual(first);
    // From outside the repeated hour into it: the first, as typing that time would give.
    expect(movedTiming(t, d("2026-11-01"), 90, NY).start).toBe("2026-11-01T05:30:00Z");
  });

  it("a start in spring-forward's gap moves to the next valid time", () => {
    expect(movedTiming(t, d("2027-03-14"), 150, NY).start).toBe("2027-03-14T07:30:00Z");
  });

  it("uses the profile zone, not the machine's", () => {
    const tokyo = "Asia/Tokyo" as TimeZoneId;
    expect(movedTiming(t, d("2026-12-10"), 540, tokyo).start).toBe("2026-12-10T00:00:00Z");
  });
});

describe("resizedTiming", () => {
  it("keeps the start, in fall-back's repeated hour too", () => {
    const second = timed("2026-11-01T06:30:00Z", "2026-11-01T07:00:00Z");
    expect(resizedTiming(second, d("2026-11-01"), 135, NY)).toEqual(
      timed("2026-11-01T06:30:00Z", "2026-11-01T07:15:00Z"),
    );
    expect(
      resizedTiming(timed("2026-11-01T06:15:00Z", "2026-11-01T06:30:00Z"), d("2026-11-01"), 105, NY)
        .end,
    ).toBe("2026-11-01T06:45:00Z");
    expect(
      resizedTiming(timed("2026-11-01T05:00:00Z", "2026-11-01T05:30:00Z"), d("2026-11-01"), 105, NY)
        .end,
    ).toBe("2026-11-01T05:45:00Z");
  });

  it("1440 is midnight of the next day", () => {
    const t = timed("2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z");
    expect(resizedTiming(t, d("2026-12-08"), 1440, NY).end).toBe("2026-12-09T05:00:00Z");
  });
});
