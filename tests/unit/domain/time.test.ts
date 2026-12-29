import { describe, expect, it, vi } from "vitest";
import {
  canonicalInstant,
  InstantRangeSchema,
  InstantSchema,
  LocalDateRangeSchema,
  LocalTimeSchema,
  TimeZoneIdSchema,
  localDateAt,
  localMidnightInstant,
} from "@/modules/shared/domain";

describe("time primitives", () => {
  it("accepts only UTC instants", () => {
    expect(InstantSchema.safeParse("2026-03-08T07:00:00Z").success).toBe(true);
    expect(InstantSchema.safeParse("2026-03-08T07:00:00.123Z").success).toBe(true);
    expect(InstantSchema.safeParse("2026-03-08T02:00:00-05:00").success).toBe(false);
    expect(InstantSchema.safeParse("2026-03-08 07:00").success).toBe(false);
  });

  it("validates IANA zones and rejects fixed offsets and junk", () => {
    expect(TimeZoneIdSchema.safeParse("America/New_York").success).toBe(true);
    expect(TimeZoneIdSchema.safeParse("UTC").success).toBe(true);
    for (const bad of ["Mars/Olympus_Mons", "", "+05:00", "-0330", "Etc/GMT+5", "etc/gmt-3"]) {
      expect(TimeZoneIdSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("canonicalizes zone names so they compare by string", () => {
    expect(TimeZoneIdSchema.parse("america/new_york")).toBe("America/New_York");
  });

  it("uses minute-precision local times", () => {
    expect(LocalTimeSchema.safeParse("09:30").success).toBe(true);
    expect(LocalTimeSchema.safeParse("24:00").success).toBe(false);
    expect(LocalTimeSchema.safeParse("09:30:15").success).toBe(false);
  });

  it("treats ranges as half-open and rejects empty or inverted ranges", () => {
    const at = "2026-01-01T10:00:00Z";
    expect(InstantRangeSchema.safeParse({ start: at, end: at }).success).toBe(false);
    expect(InstantRangeSchema.safeParse({ start: "2026-01-01T11:00:00Z", end: at }).success).toBe(
      false,
    );
  });

  it("requires an exclusive end for all-day ranges", () => {
    expect(
      LocalDateRangeSchema.safeParse({ startDate: "2026-03-03", endDate: "2026-03-04" }).success,
    ).toBe(true);
    expect(
      LocalDateRangeSchema.safeParse({ startDate: "2026-03-03", endDate: "2026-03-03" }).success,
    ).toBe(false);
  });

  it("rejects impossible dates such as 29 February in a non-leap year", () => {
    expect(
      LocalDateRangeSchema.safeParse({ startDate: "2027-02-29", endDate: "2027-03-01" }).success,
    ).toBe(false);
    expect(
      LocalDateRangeSchema.safeParse({ startDate: "2028-02-29", endDate: "2028-03-01" }).success,
    ).toBe(true);
  });
});

describe("localMidnightInstant", () => {
  it.each([
    // Ordinary days on either side of US DST changes.
    ["2026-03-07", "America/New_York", "2026-03-07T05:00:00.000Z"],
    ["2026-03-09", "America/New_York", "2026-03-09T04:00:00.000Z"],
    // DST starts at 02:00 on 2026-03-08 in New York; midnight itself exists.
    ["2026-03-08", "America/New_York", "2026-03-08T05:00:00.000Z"],
    // Southern hemisphere and half-hour / 45-minute offsets.
    ["2026-07-01", "Australia/Sydney", "2026-06-30T14:00:00.000Z"],
    ["2026-01-15", "Asia/Kolkata", "2026-01-14T18:30:00.000Z"],
    ["2026-01-15", "Asia/Kathmandu", "2026-01-14T18:15:00.000Z"],
    ["2026-01-15", "UTC", "2026-01-15T00:00:00.000Z"],
  ])("resolves %s in %s", (date, tz, expected) => {
    expect(localMidnightInstant(date, tz)).toBe(expected);
  });

  it("starts the day at 01:00 where DST skips midnight (America/Santiago, 2026-09-06)", () => {
    const start = localMidnightInstant("2026-09-06", "America/Santiago");
    // Clocks jump from 00:00 (-04) to 01:00 (-03): the first local instant is 04:00Z.
    expect(start).toBe("2026-09-06T04:00:00.000Z");
    expect(localDateAt(Date.parse(start), "America/Santiago")).toBe("2026-09-06");
    expect(localDateAt(Date.parse(start) - 1, "America/Santiago")).toBe("2026-09-05");
  });

  it("rejects malformed and impossible dates instead of rolling them over", () => {
    for (const bad of ["2026-9-6", "2024-13-45", "2027-02-29"]) {
      expect(() => localMidnightInstant(bad, "UTC"), bad).toThrow(RangeError);
    }
  });

  it("handles two-digit years literally (Date.UTC would map them to 19xx)", () => {
    expect(localMidnightInstant("0050-01-01", "UTC")).toBe("0050-01-01T00:00:00.000Z");
  });

  it("returns the next day's start when a zone skipped the whole date (Pacific/Apia 2011-12-30)", () => {
    expect(localMidnightInstant("2011-12-30", "Pacific/Apia")).toBe(
      localMidnightInstant("2011-12-31", "Pacific/Apia"),
    );
  });
});

describe("zone math cost", () => {
  it("builds one Intl formatter per zone, not one per call (planning a day makes thousands of calls)", () => {
    const Real = Intl.DateTimeFormat;
    const made = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (...args) {
      return new Real(...args);
    } as typeof Real);
    try {
      for (let h = 0; h < 200; h++) {
        const ms = Date.parse("2026-11-01T00:00:00Z") + h * 3_600_000; // across fall-back
        localDateAt(ms, "America/New_York");
        localDateAt(ms, "Asia/Tokyo");
      }
      localMidnightInstant("2026-03-08", "America/New_York");
      expect(made.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      made.mockRestore();
    }
    expect(localDateAt(Date.parse("2026-11-01T05:30:00Z"), "America/New_York")).toBe("2026-11-01");
    expect(localDateAt(Date.parse("2026-11-01T15:30:00Z"), "Asia/Tokyo")).toBe("2026-11-02");
  });
});

describe("canonicalInstant", () => {
  it("drops .000, keeps milliseconds, takes epoch ms and +00:00 offsets", () => {
    expect(canonicalInstant("2026-12-15T14:15:00.000Z")).toBe("2026-12-15T14:15:00Z");
    expect(canonicalInstant("2026-12-15T14:15:00.250Z")).toBe("2026-12-15T14:15:00.250Z");
    expect(canonicalInstant(Date.UTC(2026, 11, 15, 14, 15))).toBe("2026-12-15T14:15:00Z");
    expect(canonicalInstant("2026-12-15T14:15:00+00:00")).toBe("2026-12-15T14:15:00Z");
    expect(canonicalInstant("2026-12-15T09:15:00-05:00")).toBe("2026-12-15T14:15:00Z");
  });
});
