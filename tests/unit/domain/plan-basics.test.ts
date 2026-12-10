import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTINE,
  planBasics,
  type Basic,
  type BasicOverride,
  type Place,
  type Routine,
} from "@/modules/basics/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import {
  PlaceIdSchema,
  TimeZoneIdSchema,
  type Instant,
  type LocalDate,
} from "@/modules/shared/domain";

const zone = TimeZoneIdSchema.parse("America/New_York");
const DAY = "2026-03-02" as LocalDate;

const id = (n: number) => PlaceIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const [home, library, richards] = [id(1), id(2), id(3)];
const place = (pid: Place["id"], key: string, isHome = false): Place => ({
  id: pid,
  name: key,
  key,
  isHome,
  address: null,
  lat: null,
  lng: null,
  geocoded: false,
  source: "seen",
});
const withHome = [
  place(home, "home", true),
  place(library, "snell library"),
  place(richards, "richards hall"),
];
const noHome = withHome.filter((p) => !p.isHome);

const min = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const at = (hhmm: string, date: LocalDate = DAY) => wallTimeToInstant(date, min(hhmm), zone);

function item(
  title: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> & { date?: LocalDate; endDate?: LocalDate } = {},
): CalendarItem {
  const { date = DAY, endDate = date, ...rest } = over;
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

function plan(
  input: {
    date?: LocalDate;
    items?: CalendarItem[];
    routine?: Partial<Routine>;
    places?: Place[];
    overrides?: BasicOverride[];
    now?: Instant;
  } = {},
): Basic[] {
  return planBasics({
    date: input.date ?? DAY,
    zone,
    items: input.items ?? [],
    routine: { ...DEFAULT_ROUTINE, ...input.routine },
    places: input.places ?? [],
    walks: [],
    overrides: input.overrides ?? [],
    now: input.now ?? at("06:00"),
  });
}

type Meal = Extract<Basic, { kind: "meal"; start: Instant }>;
type Walk = Extract<Basic, { kind: "walk" }>;
const meal = (basics: Basic[], name: string) => {
  const found = basics.find((b) => b.kind === "meal" && b.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found as Meal | Extract<Basic, { missing: true }>;
};
const placed = (basics: Basic[], name: string): Meal => {
  const m = meal(basics, name);
  if ("missing" in m) throw new Error(`${name} missing`);
  return m;
};
const walks = (basics: Basic[]) => basics.filter((b): b is Walk => b.kind === "walk");
const wind = (basics: Basic[]) => basics.find((b) => b.kind === "wind");

describe("planBasics: meals", () => {
  it("places the usual meals and wind-down on an empty day", () => {
    const basics = plan();
    expect(placed(basics, "breakfast")).toMatchObject({
      key: `${DAY}:breakfast`,
      start: at("08:30"),
      end: at("09:00"),
      usual: 510,
      moved: false,
      late: null,
      skipped: false,
      pinned: false,
      past: false,
    });
    expect(placed(basics, "lunch")).toMatchObject({ start: at("12:30"), moved: false });
    expect(placed(basics, "dinner")).toMatchObject({ start: at("18:30"), moved: false });
    expect(wind(basics)).toEqual({
      kind: "wind",
      key: `${DAY}:wind`,
      start: at("23:00"),
      end: at("00:00", addDays(DAY, 1)),
    });
    expect(walks(basics)).toEqual([]);
  });

  it("moves lunch past a class; moved only at 45 minutes or more", () => {
    // 11:30 and 13:30 tie at 60 minutes from 12:30: the later one wins.
    const long = plan({ items: [item("Class", "12:00", "13:30")] });
    expect(placed(long, "lunch")).toMatchObject({ start: at("13:30"), moved: true });
    const short = plan({ items: [item("Class", "12:15", "12:45")] });
    expect(placed(short, "lunch")).toMatchObject({ start: at("12:45"), moved: false });
  });

  it("puts dinner late after a long rehearsal, or misses it when bed leaves no room", () => {
    const late = plan({ items: [item("Rehearsal", "17:00", "21:00")] });
    expect(placed(late, "dinner")).toMatchObject({
      start: at("21:00"),
      late: { after: "Rehearsal" },
      moved: true,
    });
    const none = plan({ items: [item("Rehearsal", "17:00", "23:30")] });
    expect(meal(none, "dinner")).toEqual({
      kind: "meal",
      key: `${DAY}:dinner`,
      name: "dinner",
      missing: true,
    });
  });

  it("ends a late dinner by wind-down's start", () => {
    const basics = plan({
      items: [item("Rehearsal", "17:00", "21:30")],
      routine: { bed: 1380 }, // wind-down 22:00
    });
    expect(placed(basics, "dinner").start).toBe(at("21:30"));
    const tight = plan({
      items: [item("Rehearsal", "17:00", "21:45")],
      routine: { bed: 1380 },
    });
    expect(meal(tight, "dinner")).toMatchObject({ missing: true });
  });

  it("never plans breakfast before Up at", () => {
    const basics = plan({ routine: { up: 570 } });
    expect(placed(basics, "breakfast")).toMatchObject({ start: at("09:30"), moved: true });
  });

  it("keeps a skipped meal in place, flagged", () => {
    const overrides = [{ date: DAY, meal: "lunch", skipped: true, movedMinute: null } as const];
    expect(placed(plan({ overrides }), "lunch")).toMatchObject({
      start: at("12:30"),
      skipped: true,
      pinned: false,
    });
  });

  it("pins a moved meal where the student put it, even on a busy time; others avoid it", () => {
    const overrides: BasicOverride[] = [
      { date: DAY, meal: "lunch", skipped: false, movedMinute: 600 },
      { date: addDays(DAY, 1), meal: "breakfast", skipped: true, movedMinute: null },
    ];
    const basics = plan({ items: [item("Lab", "10:00", "11:00")], overrides });
    expect(placed(basics, "lunch")).toMatchObject({
      start: at("10:00"),
      end: at("10:30"),
      pinned: true,
      moved: true,
      late: null,
    });
    expect(placed(basics, "breakfast").skipped).toBe(false); // another day's override

    const early: BasicOverride[] = [{ date: DAY, meal: "lunch", skipped: false, movedMinute: 510 }];
    // Lunch pinned at 08:30-09:00: breakfast's 08:15 and 08:45 overlap it; 09:00 ties 08:00.
    expect(placed(plan({ overrides: early }), "breakfast").start).toBe(at("09:00"));
  });

  it("marks meals that ended at or before now as past", () => {
    const basics = plan({ now: at("13:00") });
    expect(placed(basics, "breakfast").past).toBe(true);
    expect(placed(basics, "lunch").past).toBe(true);
    expect(placed(basics, "dinner").past).toBe(false);
  });

  it("ignores free, all-day and due items", () => {
    const basics = plan({
      items: [
        item("Free", "12:00", "14:00", { busy: false }),
        {
          ...item("Trip", "00:00", "00:00"),
          timing: { kind: "all_day", startDate: DAY, endDate: addDays(DAY, 1) },
        },
        {
          ...item("Due", "12:30", "12:30"),
          kind: "due",
          timing: { kind: "due", at: at("12:30"), date: DAY },
        },
      ],
    });
    expect(placed(basics, "lunch")).toMatchObject({ start: at("12:30"), moved: false });
  });
});

describe("planBasics: walks", () => {
  const library9 = item("Library", "09:00", "10:00", { location: "Snell Library" });
  const richards10 = item("Richards", "10:05", "11:00", { location: "Richards Hall 310" });

  it("walks from Home, between places, and home after the last item", () => {
    const basics = plan({ items: [library9, richards10], places: withHome });
    expect(walks(basics)).toEqual([
      {
        kind: "walk",
        key: `${DAY}:walk:0`,
        from: home,
        to: library,
        start: at("08:45"),
        end: at("09:00"),
        minutes: 15,
        estimated: true,
        before: library9.key,
        tight: false,
        past: false,
      },
      expect.objectContaining({
        key: `${DAY}:walk:1`,
        from: library,
        to: richards,
        start: at("09:50"),
        end: at("10:05"),
        before: richards10.key,
        tight: true,
      }),
      expect.objectContaining({
        key: `${DAY}:walk:2`,
        from: richards,
        to: home,
        start: at("11:00"),
        end: at("11:15"),
        before: null,
        tight: false,
      }),
    ]);
    // Breakfast avoids the walk (08:45-09:00): 08:45 is busy, so 08:15.
    expect(placed(basics, "breakfast").start).toBe(at("08:15"));
  });

  it("uses the student's own minutes", () => {
    const basics = planBasics({
      date: DAY,
      zone,
      items: [library9],
      routine: DEFAULT_ROUTINE,
      places: withHome,
      walks: [{ a: home, b: library, minutes: 7, source: "you" }],
      overrides: [],
      now: at("23:59"),
    });
    expect(walks(basics)[0]).toMatchObject({
      start: at("08:53"),
      minutes: 7,
      estimated: false,
      past: true,
    });
  });

  it("an online or room-only item keeps the student where they were", () => {
    const basics = plan({
      items: [
        library9,
        item("Call", "10:00", "10:30", { location: "Zoom" }),
        item("Room", "10:30", "11:00", { location: "Room 310" }),
        item("Study", "11:00", "12:00", { location: "Snell Library, 2nd floor" }),
      ],
      places: withHome,
    });
    expect(walks(basics).map((w) => [w.from, w.to, w.start])).toEqual([
      [home, library, at("08:45")],
      [library, home, at("12:00")],
    ]);
  });

  it("without Home, starts at the first placed item and never walks home", () => {
    const basics = plan({ items: [library9, richards10], places: noHome });
    expect(walks(basics).map((w) => [w.from, w.to])).toEqual([[library, richards]]);
  });

  it("ignores a free item's place", () => {
    const basics = plan({
      items: [{ ...library9, busy: false }],
      places: withHome,
    });
    expect(walks(basics)).toEqual([]);
  });
});

describe("planBasics: an item that crosses midnight", () => {
  const next = addDays(DAY, 1);
  const party = item("Party", "23:00", "01:00", { endDate: next, location: "Richards Hall" });

  it("on its first day, blocks 23:00-24:00 and has no walk home", () => {
    const basics = plan({
      items: [item("Rehearsal", "17:00", "21:30"), party],
      places: withHome,
    });
    expect(walks(basics).map((w) => [w.from, w.to, w.start, w.end])).toEqual([
      [home, richards, at("22:45"), at("23:00")],
    ]);
    // Wind-down starts 23:00; dinner can't run into the walk at 22:45.
    expect(placed(basics, "dinner")).toMatchObject({
      start: at("21:30"),
      late: { after: "Rehearsal" },
    });
    const later = plan({
      items: [item("Rehearsal", "17:00", "22:30"), party],
      places: withHome,
    });
    expect(meal(later, "dinner")).toMatchObject({ missing: true });
  });

  it("on the next day, holds 00:00-01:00 with no walk before and the walk home at 01:00", () => {
    const basics = plan({ date: next, items: [party], places: withHome });
    expect(walks(basics)).toEqual([
      expect.objectContaining({
        key: `${next}:walk:0`,
        from: richards,
        to: home,
        start: at("01:00", next),
        end: at("01:15", next),
        before: null,
      }),
    ]);
    expect(placed(basics, "lunch").start).toBe(at("12:30", next));
  });

  it("has no walk home for an item that ends exactly at midnight", () => {
    const late = item("Shift", "22:00", "00:00", { endDate: next, location: "Snell Library" });
    const basics = plan({ items: [late], places: withHome });
    expect(walks(basics).map((w) => [w.from, w.to])).toEqual([[home, library]]);
    expect(walks(plan({ date: next, items: [late], places: withHome }))).toEqual([]);
  });

  it("has no walk before an item that starts exactly at midnight, and keys stay consecutive", () => {
    const night = item("Shift", "00:00", "02:00", { location: "Snell Library" });
    const morning = item("Class", "09:00", "10:00", { location: "Richards Hall" });
    const basics = plan({ items: [night, morning], places: withHome });
    expect(walks(basics).map((w) => [w.key, w.from, w.to, w.start])).toEqual([
      [`${DAY}:walk:0`, library, richards, at("08:45")],
      [`${DAY}:walk:1`, richards, home, at("10:00")],
    ]);
  });

  it("clips a walk that would start before midnight, keeping its real minutes", () => {
    const early = item("Shift", "00:10", "02:00", { location: "Snell Library" });
    const basics = plan({ items: [early], places: withHome });
    expect(walks(basics)[0]).toMatchObject({
      start: at("00:00"),
      end: at("00:10"),
      minutes: 15,
      tight: false,
    });
  });
});

describe("planBasics: bedtime and DST", () => {
  it("clips wind-down to the day when bed is after midnight", () => {
    const basics = plan({ routine: { bed: 30 } });
    expect(wind(basics)).toMatchObject({ start: at("23:30"), end: at("00:00", addDays(DAY, 1)) });
  });

  it("keeps meals at New York wall-clock time on both DST days", () => {
    const spring = plan({ date: "2026-03-08" as LocalDate });
    expect(placed(spring, "lunch").start).toBe("2026-03-08T16:30:00Z");
    expect(placed(spring, "breakfast").start).toBe("2026-03-08T12:30:00Z");
    const fall = plan({ date: "2026-11-01" as LocalDate });
    expect(placed(fall, "lunch").start).toBe("2026-11-01T17:30:00Z");
    expect(placed(fall, "breakfast").start).toBe("2026-11-01T13:30:00Z");
  });

  it("has no wind-down on the day when the whole band is after midnight", () => {
    const basics = plan({ routine: { bed: 90 }, items: [item("Rehearsal", "17:00", "23:00")] });
    expect(wind(basics)).toBeUndefined();
    // Late dinner may then run to midnight.
    expect(placed(basics, "dinner").start).toBe(at("23:00"));
  });
});
