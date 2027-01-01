process.env.TZ = "UTC"; // the server's zone differs from the user's (Los Angeles)
import { describe, expect, it } from "vitest";
import { dayDivider } from "@/components/ask/day-divider";
import { instant, zone } from "./fixtures";

const LA = zone("America/Los_Angeles");
const NOW = instant("2027-01-01T20:00:00Z"); // Fri Jan 1, noon in Los Angeles

describe("the chat's day dividers", () => {
  it("read Today and Yesterday in the person's zone, across the year end", () => {
    expect(dayDivider(instant("2027-01-01T09:00:00Z"), NOW, LA)).toBe("Today");
    // Jan 1 in UTC, still Dec 31 in Los Angeles.
    expect(dayDivider(instant("2027-01-01T06:00:00Z"), NOW, LA)).toBe("Yesterday");
  });

  it("read the weekday and date further back, with the year when it isn't this one", () => {
    const thursday = instant("2027-01-07T20:00:00Z");
    expect(dayDivider(instant("2027-01-04T20:00:00Z"), thursday, LA)).toBe("Mon Jan 4");
    expect(dayDivider(instant("2027-01-01T06:00:00Z"), thursday, LA)).toBe("Thu Dec 31, 2026");
    expect(dayDivider(instant("2026-12-29T20:00:00Z"), NOW, LA)).toBe("Tue Dec 29, 2026");
  });
});
