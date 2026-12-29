import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTINE,
  planNight,
  sleepTarget,
  usualNight,
  type Routine,
  type SleepOverride,
} from "@/modules/basics/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { TimeZoneIdSchema, type Instant, type LocalDate } from "@/modules/shared/domain";

const zone = TimeZoneIdSchema.parse("America/New_York");
const NIGHT = "2026-03-02" as LocalDate; // Monday night
const NEXT = addDays(NIGHT, 1);

const min = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const at = (hhmm: string, date: LocalDate = NIGHT) => wallTimeToInstant(date, min(hhmm), zone);

function item(
  title: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> & { date?: LocalDate; endDate?: LocalDate } = {},
): CalendarItem {
  const { date = NIGHT, endDate = date, ...rest } = over;
  return {
    key: `event:${title}`,
    kind: "event",
    title,
    timing: { kind: "timed", start: at(from, date), end: at(to, endDate) },
    location: null,
    busy: true,
    ...rest,
  } as CalendarItem;
}

function night(
  input: {
    night?: LocalDate;
    items?: CalendarItem[];
    walks?: { start: Instant; end: Instant }[];
    routine?: Partial<Routine>;
    override?: SleepOverride | null;
    now?: Instant;
  } = {},
) {
  return planNight({
    night: input.night ?? NIGHT,
    zone,
    items: input.items ?? [],
    walks: input.walks ?? [],
    routine: { ...DEFAULT_ROUTINE, ...input.routine },
    override: input.override ?? null,
    now: input.now ?? at("12:00"),
  });
}

describe("routine: the usual night", () => {
  it("is bed to up, in minutes after the night date's midnight", () => {
    expect(sleepTarget(DEFAULT_ROUTINE)).toBe(480);
    expect(usualNight(DEFAULT_ROUTINE)).toEqual({ bed: 1440, wake: 1920 });
    const shift = { ...DEFAULT_ROUTINE, up: 900, bed: 420 };
    expect(sleepTarget(shift)).toBe(480);
    expect(usualNight(shift)).toEqual({ bed: 1860, wake: 2340 });
    expect(sleepTarget({ ...DEFAULT_ROUTINE, up: 480, bed: 480 })).toBe(0);
  });
});

describe("planNight", () => {
  it("places the usual night on a free calendar", () => {
    expect(night()).toEqual({
      kind: "sleep",
      key: `${NIGHT}:sleep`,
      night: NIGHT,
      start: at("00:00", NEXT),
      end: at("08:00", NEXT),
      usual: { bed: 1440, wake: 1920 },
      moved: false,
      short: false,
      pinned: false,
      past: false,
      after: null,
      afterAt: null,
      beforeAt: null,
      before: null,
    });
  });

  it("is past once it has ended", () => {
    expect(night({ now: at("08:00", NEXT) })?.past).toBe(true);
    expect(night({ now: at("07:59", NEXT) })?.past).toBe(false);
  });

  it("goes to bed after a late party and sleeps in", () => {
    const party = item("Party", "22:00", "01:00", { endDate: NEXT });
    expect(night({ items: [party] })).toMatchObject({
      start: at("01:00", NEXT),
      end: at("09:00", NEXT),
      moved: true,
      short: false,
      after: "Party",
      before: null,
    });
  });

  it("names the party, not the walk home, when the walk pushes bed", () => {
    const party = item("Party", "22:00", "01:00", { endDate: NEXT });
    const walkHome = { start: at("01:00", NEXT), end: at("01:15", NEXT) };
    expect(night({ items: [party], walks: [walkHome] })).toMatchObject({
      start: at("01:15", NEXT),
      end: at("09:15", NEXT),
      after: "Party",
    });
  });

  it("keeps a walk home on the evening side, even when it starts after the middle", () => {
    // 01:00-04:30 covers 3.5h of the night (under half), and the walk home ends at 04:45.
    const lab = item("Lab", "01:00", "04:30", { date: NEXT });
    const walkHome = { start: at("04:30", NEXT), end: at("04:45", NEXT) };
    expect(night({ items: [lab], walks: [walkHome] })).toMatchObject({
      start: at("04:45", NEXT),
      end: at("12:45", NEXT),
      short: false,
      moved: true,
      after: "Lab",
      before: null,
    });
  });

  it("wakes for the walk to an early class and names the class", () => {
    const lecture = item("Class", "08:00", "09:00", { date: NEXT });
    const walkThere = { start: at("07:45", NEXT), end: at("08:00", NEXT) };
    expect(night({ items: [lecture], walks: [walkThere] })).toMatchObject({
      start: at("23:45"),
      end: at("07:45", NEXT),
      moved: false,
      short: false,
      before: "Class",
    });
  });

  it("is short between a party until 02:30 and an 08:00 class", () => {
    const party = item("Party", "22:00", "02:30", { endDate: NEXT });
    const lecture = item("Class", "08:00", "09:30", { date: NEXT });
    expect(night({ items: [party, lecture] })).toMatchObject({
      start: at("02:30", NEXT),
      end: at("08:00", NEXT),
      short: true,
      moved: true,
      after: "Party",
      before: "Class",
    });
  });

  it("goes to bed earlier for a 06:00 class", () => {
    const lecture = item("Class", "06:00", "07:00", { date: NEXT });
    expect(night({ items: [lecture] })).toMatchObject({
      start: at("22:00"),
      end: at("06:00", NEXT),
      moved: true,
      short: false,
      after: null,
      before: "Class",
    });
  });

  it("goes to bed at most 2h early, so a 05:00 class makes a short night", () => {
    const lecture = item("Class", "05:00", "06:00", { date: NEXT });
    expect(night({ items: [lecture] })).toMatchObject({
      start: at("22:00"),
      end: at("05:00", NEXT),
      short: true,
      before: "Class",
    });
  });

  it("leaves the night to a busy Sleep event on the calendar", () => {
    const sleep = item("Sleep", "23:30", "07:30", { endDate: NEXT });
    expect(night({ items: [sleep] })).toBeNull();
  });

  it("ignores a free event over the night", () => {
    const free = item("Stargazing", "23:00", "07:00", { endDate: NEXT, busy: false });
    expect(night({ items: [free] })).toMatchObject({
      start: at("00:00", NEXT),
      end: at("08:00", NEXT),
      moved: false,
    });
  });

  it("places a pinned night whatever the calendar says", () => {
    const party = item("Party", "22:00", "03:00", { endDate: NEXT });
    expect(night({ items: [party], override: { night: NIGHT, bed: 60, wake: 600 } })).toMatchObject(
      {
        start: at("01:00", NEXT),
        end: at("10:00", NEXT),
        pinned: true,
        moved: true,
        short: false,
        after: null,
        before: null,
      },
    );
  });

  it("reads a pinned bed as the occurrence nearest the usual bed", () => {
    const pinned = (bed: string, wake: string, routine?: Partial<Routine>) =>
      night({ routine, override: { night: NIGHT, bed: min(bed), wake: min(wake) } });
    // Default routine (bed 24:00): same as before.
    expect(pinned("23:00", "07:00")).toMatchObject({ start: at("23:00"), end: at("07:00", NEXT) });
    expect(pinned("01:00", "09:00")).toMatchObject({ start: at("01:00", NEXT) });
    expect(pinned("12:00", "20:00")).toMatchObject({ start: at("12:00"), end: at("20:00") });
    // Night shift (bed 07:00, up 15:00): a bed-12:00 night is still the next date's.
    expect(pinned("12:00", "20:00", { up: 900, bed: 420 })).toMatchObject({
      start: at("12:00", NEXT),
      end: at("20:00", NEXT),
    });
    // Bed after midnight (01:00, up 09:00): a 23:30 pin stays on the night date.
    expect(pinned("23:30", "08:00", { up: 540, bed: 60 })).toMatchObject({
      start: at("23:30"),
      end: at("08:00", NEXT),
    });
  });

  it("places a night-shift sleep mid-day on the next date", () => {
    expect(night({ routine: { up: 900, bed: 420 } })).toMatchObject({
      start: at("07:00", NEXT),
      end: at("15:00", NEXT),
      usual: { bed: 1860, wake: 2340 },
      moved: false,
    });
  });

  it("puts a bed after midnight on the next date", () => {
    expect(night({ routine: { up: 540, bed: 60 } })).toMatchObject({
      start: at("01:00", NEXT),
      end: at("09:00", NEXT),
      moved: false,
    });
  });

  it("has no night when up equals bed", () => {
    expect(night({ routine: { up: 480, bed: 480 } })).toBeNull();
  });

  it("keeps 8 wall-clock hours across spring-forward and fall-back", () => {
    const spring = night({ night: "2026-03-07" as LocalDate });
    expect(spring).toMatchObject({
      start: "2026-03-08T05:00:00Z",
      end: "2026-03-08T12:00:00Z", // 7 real hours
      short: false,
      moved: false,
    });
    const fall = night({ night: "2026-10-31" as LocalDate });
    expect(fall).toMatchObject({
      start: "2026-11-01T04:00:00Z",
      end: "2026-11-01T13:00:00Z", // 9 real hours
      short: false,
      moved: false,
    });
  });

  it("places the last night of the year and of a month into the next", () => {
    expect(night({ night: "2026-12-31" as LocalDate })).toMatchObject({
      key: "2026-12-31:sleep",
      start: "2027-01-01T05:00:00Z",
      end: "2027-01-01T13:00:00Z",
    });
    expect(night({ night: "2026-01-31" as LocalDate })).toMatchObject({
      start: "2026-02-01T05:00:00Z",
      end: "2026-02-01T13:00:00Z",
    });
  });

  it("works the same in a zone far from the server's", () => {
    const tokyo = TimeZoneIdSchema.parse("Asia/Tokyo");
    const placed = planNight({
      night: NIGHT,
      zone: tokyo,
      items: [],
      walks: [],
      routine: DEFAULT_ROUTINE,
      override: null,
      now: at("12:00"),
    });
    expect(placed).toMatchObject({ start: "2026-03-02T15:00:00Z", end: "2026-03-02T23:00:00Z" });
  });
});
