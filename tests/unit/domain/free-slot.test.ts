import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE, offRanges } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { assignSlots, findFreeSlot, findSlotOnDay } from "@/modules/planning/domain";
import {
  canonicalInstant,
  type InstantRange,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const at = (iso: string) => canonicalInstant(iso);
const range = (start: string, end: string): InstantRange => ({ start: at(start), end: at(end) });
const OFF = offRanges(DEFAULT_ROUTINE); // 22:00 to 08:00
// Up 15:00, bed 07:00, no heavy work after 05:00: off 05:00 to 15:00.
const NIGHT_SHIFT = offRanges({ ...DEFAULT_ROUTINE, up: 900, bed: 420, heavyAfter: 300 });
// 2026-12-10 is EST (UTC-5): local 08:00 = 13:00Z.
const find = (now: string, minutes: number, busy: InstantRange[] = [], zone = NY, off = OFF) =>
  findFreeSlot({ busy, minutes, now: at(now), zone, off });

describe("findFreeSlot", () => {
  it("starts at the routine's wake, 08:00, before it", () => {
    expect(find("2026-12-10T11:00:00Z", 60)).toBe("2026-12-10T13:00:00Z"); // 06:00 EST
  });

  it("offers a night shift's early morning and never its sleep, 05:00 to 15:00", () => {
    expect(find("2026-12-10T05:00:00Z", 60, [], NY, NIGHT_SHIFT)).toBe("2026-12-10T05:00:00Z");
    // 04:30 would run into 05:00; the next free start is 15:00.
    expect(find("2026-12-10T09:20:00Z", 60, [], NY, NIGHT_SHIFT)).toBe("2026-12-10T20:00:00Z");
  });

  it("honours the heavy-work cutoff for an afternoon sleeper and an early riser", () => {
    // 10:30 EST: an hour would run past the 11:00 cutoff.
    const sleeper = offRanges({ ...DEFAULT_ROUTINE, up: 1260, heavyAfter: 660, bed: 780 });
    expect(find("2026-12-10T15:30:00Z", 60, [], NY, sleeper)).toBe("2026-12-11T02:00:00Z"); // 21:00
    const riser = offRanges({ ...DEFAULT_ROUTINE, up: 240, heavyAfter: 660, bed: 1200 });
    expect(find("2026-12-10T15:30:00Z", 60, [], NY, riser)).toBe("2026-12-11T09:00:00Z"); // 04:00
  });

  it("skips a night shift's 02:00 spring-forward gap and resumes at 03:00", () => {
    // 2027-03-14 New York: 00:00 EST is 05:00Z, 03:00 EDT is 07:00Z; busy until then.
    const busy = [range("2027-03-14T05:00:00Z", "2027-03-14T07:00:00Z")];
    expect(find("2027-03-14T05:00:00Z", 60, busy, NY, NIGHT_SHIFT)).toBe("2027-03-14T07:00:00Z");
    expect(find("2027-03-14T05:00:00Z", 60, [], NY, NIGHT_SHIFT)).toBe("2027-03-14T05:00:00Z");
  });

  it("keeps off hours on day 10 of the search, where no basics were passed (no 03:00)", () => {
    const today = "2026-12-10" as LocalDate;
    // Days 0-9 fully busy; day 10 (2026-12-20) has nothing busy at all.
    const busy = [
      { start: at("2026-12-10T05:00:00Z"), end: wallTimeToInstant(addDays(today, 10), 0, NY) },
    ];
    expect(find("2026-12-10T11:00:00Z", 60, busy)).toBe(
      wallTimeToInstant(addDays(today, 10), 480, NY),
    );
  });

  it("rounds now up to the next half hour, and keeps an exact half hour", () => {
    expect(find("2026-12-10T15:05:00Z", 60)).toBe("2026-12-10T15:30:00Z");
    expect(find("2026-12-10T15:30:00Z", 60)).toBe("2026-12-10T15:30:00Z");
  });

  it("skips busy ranges on the half-hour grid", () => {
    const now = "2026-12-10T13:40:00Z";
    expect(find(now, 60, [range("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z")])).toBe(
      "2026-12-10T15:00:00Z",
    );
    expect(find(now, 30, [range("2026-12-10T14:15:00Z", "2026-12-10T14:45:00Z")])).toBe(
      "2026-12-10T15:00:00Z",
    );
  });

  it("moves to tomorrow when the task would pass 22:00", () => {
    const now = "2026-12-11T02:20:00Z"; // 21:20 EST on the 10th
    expect(find(now, 60)).toBe("2026-12-11T13:00:00Z");
    expect(find(now, 30)).toBe("2026-12-11T02:30:00Z");
  });

  it("returns null when 14 days are full, and never day 15", () => {
    const all = [range("2026-12-10T00:00:00Z", "2026-12-24T05:00:00Z")];
    expect(find("2026-12-10T13:10:00Z", 60, all)).toBeNull();
    const first14 = [range("2026-12-10T00:00:00Z", "2026-12-24T04:59:00Z")];
    expect(find("2026-12-10T13:10:00Z", 60, first14)).toBeNull();
  });

  it("handles the fall-back day", () => {
    expect(find("2026-11-01T05:00:00Z", 60)).toBe("2026-11-01T13:00:00Z"); // 08:00 EST
  });

  it("handles the spring-forward day", () => {
    expect(find("2026-03-08T05:00:00Z", 60)).toBe("2026-03-08T12:00:00Z"); // 08:00 EDT
  });

  it("uses the viewer zone, not the process zone", () => {
    expect(find("2026-12-10T00:00:00Z", 60, [], TOKYO)).toBe("2026-12-10T00:00:00Z");
  });
});

describe("assignSlots", () => {
  const now = at("2026-12-10T13:10:00Z");
  const base = { busy: [], now, zone: NY, off: OFF, minutesOf: (n: number) => n };

  it("gives each item the next free slot", () => {
    const slots = assignSlots([{ m: 60 }, { m: 60 }, { m: 60 }], {
      ...base,
      minutesOf: (i) => i.m,
    });
    expect([...slots.values()]).toEqual([
      "2026-12-10T13:30:00Z",
      "2026-12-10T14:30:00Z",
      "2026-12-10T15:30:00Z",
    ]);
  });

  it("gives null to an item that fits nowhere and still assigns later ones", () => {
    const busy = [range("2026-12-10T13:00:00Z", "2026-12-24T05:00:00Z")];
    const slots = assignSlots([900, 30], { ...base, busy });
    expect(slots.get(900)).toBeNull();
    expect(slots.get(30)).toBeNull(); // everything busy
    const small = assignSlots([900, 30], base);
    expect(small.get(900)).toBeNull();
    expect(small.get(30)).toBe("2026-12-10T13:30:00Z");
  });
});

describe("findSlotOnDay", () => {
  const on = (
    date: string,
    o: {
      now?: string;
      minutes?: number;
      from?: number;
      off?: [number, number][];
      busy?: InstantRange[];
      zone?: TimeZoneId;
    } = {},
  ) =>
    findSlotOnDay({
      busy: o.busy ?? [],
      minutes: o.minutes ?? 30,
      date: date as LocalDate,
      fromMinute: o.from ?? 0,
      off: o.off ?? OFF,
      now: at(o.now ?? "2026-12-09T20:00:00Z"),
      zone: o.zone ?? NY,
    });

  it("takes the first free half hour on a future day", () => {
    expect(on("2026-12-12")).toBe("2026-12-12T13:00:00Z");
    expect(
      on("2026-12-12", { busy: [range("2026-12-12T13:00:00Z", "2026-12-12T13:30:00Z")] }),
    ).toBe("2026-12-12T13:30:00Z");
  });

  it("starts today from now rounded up", () => {
    expect(on("2026-12-09", { now: "2026-12-09T20:05:00Z" })).toBe("2026-12-09T20:30:00Z");
  });

  it("starts at fromMinute (6pm)", () => {
    expect(on("2026-12-12", { from: 1080 })).toBe("2026-12-12T23:00:00Z");
  });

  it("takes the first grid half hour after off hours: 7:30am for a 7:15 riser", () => {
    const off = offRanges({ ...DEFAULT_ROUTINE, up: 435 });
    expect(on("2026-12-12", { off })).toBe("2026-12-12T12:30:00Z");
  });

  it("never ends after 22:00", () => {
    expect(on("2026-12-12", { minutes: 60, from: 1260 })).toBe("2026-12-13T02:00:00Z");
    expect(on("2026-12-12", { minutes: 60, from: 1290 })).toBeNull();
  });

  it("is null on a full day", () => {
    expect(
      on("2026-12-12", { busy: [range("2026-12-12T00:00:00Z", "2026-12-13T12:00:00Z")] }),
    ).toBeNull();
  });

  it("puts 08:00 on 2026-03-08 New York at 12:00Z (EDT)", () => {
    expect(on("2026-03-08", { now: "2026-03-01T00:00:00Z" })).toBe("2026-03-08T12:00:00Z");
  });
});
