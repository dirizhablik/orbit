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

  it("movedStart moves the start by the snapped distance and clamps", () => {
    // Pressed 10 minutes into a block at 600; the pointer is now at 700.
    expect(movedStart(700, 610, 600, 480)).toBe(690);
    expect(movedStart(300, 600, 600, 480)).toBe(480);
    expect(movedStart(1440, 600, 600, 480)).toBe(1425);
  });

  it("movedStart from yesterday (a negative start) stops at the earliest given", () => {
    // 10:45pm yesterday is -75; the earliest that still shows 15 minutes of a 7:15am end is -495.
    expect(movedStart(400, 430, -75, -495)).toBe(-105);
    expect(movedStart(-2000, 430, -75, -495)).toBe(-495);
  });

  it("movedStart keeps an off-grid start's offset; a wiggle moves nothing", () => {
    expect(movedStart(625, 622, 620, 480)).toBe(620); // 10:20 stays 10:20
    expect(movedStart(640, 622, 620, 480)).toBe(635); // 15 minutes later
    expect(movedStart(1440, 1432, 1430, 480)).toBe(1430); // never pushed back by the cap
  });

  it("resizedEnd moves the end by the snapped distance, keeps 15 minutes, stops at midnight", () => {
    // Pressed on the bottom edge of a 600–660 block.
    expect(resizedEnd(1000, 660, 660, 600)).toBe(1005);
    expect(resizedEnd(605, 660, 660, 600)).toBe(615);
    expect(resizedEnd(1500, 660, 660, 600)).toBe(1440);
  });

  it("resizedEnd keeps an off-grid end's offset; a wiggle changes nothing", () => {
    expect(resizedEnd(652, 650, 650, 600)).toBe(650); // ends 10:50 still
    expect(resizedEnd(668, 650, 650, 600)).toBe(665);
    expect(resizedEnd(600, 610, 610, 600)).toBe(610); // a 10-minute event isn't stretched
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

  it("an end in the second repeated hour stays in it: in place is a no-op, not an hour shorter", () => {
    // 00:30 EDT to 01:30 EST: two hours, its end in the second 1:30.
    const t = timed("2026-11-01T04:30:00Z", "2026-11-01T06:30:00Z");
    expect(resizedTiming(t, d("2026-11-01"), 90, NY)).toEqual(t);
    expect(resizedTiming(t, d("2026-11-01"), 105, NY).end).toBe("2026-11-01T06:45:00Z");
    // Out of the repeated hour, the wall time has one instant.
    expect(resizedTiming(t, d("2026-11-01"), 150, NY).end).toBe("2026-11-01T07:30:00Z");
  });

  it("1440 is midnight of the next day", () => {
    const t = timed("2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z");
    expect(resizedTiming(t, d("2026-12-08"), 1440, NY).end).toBe("2026-12-09T05:00:00Z");
  });
});
