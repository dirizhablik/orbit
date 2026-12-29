import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTINE,
  planBasics,
  type BasicOverride,
  type Place,
  type Routine,
} from "@/modules/basics/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain/life-area";
import { noticesFor } from "@/modules/notices/domain";
import {
  LifeAreaIdSchema,
  PlaceIdSchema,
  TimeZoneIdSchema,
  type Instant,
  type LocalDate,
} from "@/modules/shared/domain";

const zone = TimeZoneIdSchema.parse("America/New_York");
const DAY = "2026-03-02" as LocalDate;
const min = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const at = (hhmm: string, date: LocalDate = DAY) => wallTimeToInstant(date, min(hhmm), zone);
const clock = (i: Instant) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" })
    .format(new Date(i))
    .replace(/:00/, "")
    .replace(" ", "")
    .toLowerCase();

const schoolId = LifeAreaIdSchema.parse("00000000-0000-4000-8000-0000000000a1");
const funId = LifeAreaIdSchema.parse("00000000-0000-4000-8000-0000000000a2");
const areas = [
  { id: schoolId, kind: "academics" },
  { id: funId, kind: "hobbies" },
] as LifeArea[];

const item = (
  title: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> = {},
): CalendarItem =>
  ({
    key: `event:${title}`,
    kind: "event",
    title,
    timing: { kind: "timed", start: at(from), end: at(to) },
    lifeAreaId: null,
    origin: null,
    location: null,
    busy: true,
    ...over,
  }) as CalendarItem;
const imported = { provider: "google", calendarName: "x" } as const;

function run(
  items: CalendarItem[],
  over: {
    now?: string;
    routine?: Partial<Routine>;
    places?: Place[];
    dismissed?: string[];
    overrides?: BasicOverride[];
    date?: LocalDate;
    /** An exact instant for now, e.g. with milliseconds; wins over `now`. */
    nowAt?: Instant;
  } = {},
) {
  const routine = { ...DEFAULT_ROUTINE, ...over.routine };
  const now = over.nowAt ?? at(over.now ?? "10:00");
  const date = over.date ?? DAY;
  const places = over.places ?? [];
  const basics = planBasics({
    date,
    zone,
    items,
    routine,
    places,
    walks: [],
    overrides: over.overrides ?? [],
    nearby: [],
    sleepOverrides: [],
    now,
  });
  return noticesFor({
    date,
    zone,
    now,
    items,
    basics,
    routine,
    places,
    areas,
    dismissed: over.dismissed ?? [],
    clock,
  });
}

const dinnerDay = (prepOrigin: CalendarItem["origin"]) => [
  item("Prep", "16:30", "17:30", { origin: prepOrigin }),
  item("Rehearsal", "17:30", "23:00", { origin: imported, key: "event:reh" }),
];
const bed0 = { bed: 0 };

describe("noticesFor: missing meals", () => {
  it("offers to end an Orbit event early and eat", () => {
    const [n] = run(dinnerDay(null), { routine: bed0 });
    expect(n).toMatchObject({
      id: "no_time:2026-03-02:dinner",
      title: "There's no time for dinner today",
      fix: {
        label: "End Prep at 5pm, eat at 5pm",
        action: { kind: "end_event", itemKey: "event:Prep", end: at("17:00"), logKind: "meal_fix" },
      },
    });
  });

  it("offers a snack when the blocker is imported", () => {
    const [n] = run(dinnerDay(imported), { routine: bed0 });
    expect(n?.fix).toMatchObject({
      label: "Add a snack at 4:15pm",
      action: { kind: "add_snack", start: at("16:15"), logKind: "meal_fix" },
    });
  });

  it("never offers a snack inside the night's sleep", () => {
    // Asleep until 08:00, then an imported class until 11:00: breakfast has no time.
    const items = [item("Class", "08:00", "11:00", { origin: imported })];
    const n = run(items, { now: "05:00" }).find((x) => x.id.endsWith(":breakfast"));
    expect(n?.title).toBe("There's no time for breakfast today");
    expect(n?.fix).toBeNull();
  });

  it("offers no fix when every minute before the long item is busy", () => {
    const items = [...dinnerDay(imported), item("Block", "09:00", "17:30", { origin: imported })];
    const n = run(items, { routine: bed0 }).find((x) => x.id.endsWith(":dinner"));
    expect(n?.title).toBe("There's no time for dinner today");
    expect(n?.fix).toBeNull();
  });

  it("never offers an eat-at time before the meal window", () => {
    const items = [
      item("Prep", "16:00", "17:15"),
      item("Rehearsal", "17:15", "23:00", { origin: imported, key: "event:reh" }),
    ];
    const n = run(items, { routine: bed0 }).find((x) => x.id.endsWith(":dinner"));
    expect(n?.fix?.action.kind).toBe("add_snack");
  });

  it("needs the eat slot after now and the end not before now", () => {
    const dinner = (now: string) =>
      run(dinnerDay(null), { routine: bed0, now }).find((x) => x.id.endsWith(":dinner"));
    expect(dinner("17:00")?.fix?.action.kind).not.toBe("end_event");
    expect(dinner("17:15")?.fix?.action.kind).not.toBe("end_event");
    expect(dinner("16:45")?.fix?.action.kind).toBe("end_event");
  });

  it("is silent with Protect meals off", () => {
    expect(run(dinnerDay(null), { routine: { ...bed0, protectMeals: false } })).toEqual([]);
  });

  it("is silent once the meal's window has ended", () => {
    expect(run(dinnerDay(null), { routine: bed0, now: "21:00" })).toEqual([]);
  });
});

describe("noticesFor: moved and skipped meals", () => {
  it("names the class that runs through the usual time, with no fix", () => {
    const [n] = run([item("Chem", "12:00", "13:30", { origin: imported })], { now: "09:00" });
    expect(n).toMatchObject({
      id: "moved:2026-03-02:lunch",
      title: "Lunch moved to 1:30pm",
      body: "Chem runs through 12:30pm.",
      fix: null,
    });
  });

  it("adds the walk when one starts within the hour", () => {
    const homeId = PlaceIdSchema.parse("00000000-0000-4000-8000-000000000001");
    const hallId = PlaceIdSchema.parse("00000000-0000-4000-8000-000000000003");
    const mk = (id: typeof homeId, key: string, isHome: boolean): Place => ({
      id,
      name: key,
      key,
      isHome,
      address: null,
      lat: null,
      lng: null,
      geocoded: false,
      source: "seen",
    });
    const items = [
      item("Chem", "12:00", "13:30", { origin: imported }),
      item("Lab", "14:30", "15:30", { origin: imported, location: "Hall" }),
    ];
    const places = [mk(homeId, "home", true), mk(hallId, "hall", false)];
    const [n] = run(items, { now: "13:45", places }); // lunch 1:30 to 2pm hasn't ended
    expect(n?.body).toBe("Chem runs through 12:30pm. Leave 2:15pm, about 15 min.");
    expect(run(items, { now: "13:00", places })[0]?.body).toBe("Chem runs through 12:30pm.");
  });

  it("shows no skipped meal with Protect meals off (no meal notices)", () => {
    const out = run([item("Exam", "15:00", "17:00", { origin: imported })], {
      routine: { protectMeals: false },
      overrides: [{ date: DAY, meal: "lunch", skipped: true, movedMinute: null }],
    });
    expect(out).toEqual([]);
  });

  it("says nothing about a meal the student moved", () => {
    const out = run([], {
      now: "09:00",
      overrides: [{ date: DAY, meal: "lunch", skipped: false, movedMinute: min("14:00") }],
    });
    expect(out).toEqual([]);
  });

  it("says nothing about a moved meal that has ended", () => {
    const chem = [item("Chem", "12:00", "13:30", { origin: imported })];
    expect(run(chem, { now: "13:45" }).map((n) => n.id)).toEqual(["moved:2026-03-02:lunch"]);
    expect(run(chem, { now: "14:00" })).toEqual([]); // lunch 1:30 to 2pm is over
  });

  it("still offers the snack after the skipped meal's time, until the long item starts", () => {
    const items = [item("Exam", "15:00", "17:00", { origin: imported })];
    const overrides = [{ date: DAY, meal: "lunch" as const, skipped: true, movedMinute: null }];
    for (const now of ["12:45", "13:00", "14:30"])
      expect(run(items, { now, overrides }).map((n) => n.id)).toEqual(["skipped:2026-03-02:lunch"]);
    expect(run(items, { now: "15:30", overrides })).toEqual([]);
  });

  it("offers a snack before the next long item when a meal is skipped", () => {
    const items = [item("Exam", "15:00", "17:00", { origin: imported })];
    const now = at("10:00");
    const routine = DEFAULT_ROUTINE;
    const basics = planBasics({
      date: DAY,
      zone,
      items,
      routine,
      places: [],
      walks: [],
      overrides: [{ date: DAY, meal: "lunch", skipped: true, movedMinute: null }],
      nearby: [],
      sleepOverrides: [],
      now,
    });
    const out = noticesFor({
      date: DAY,
      zone,
      now,
      items,
      basics,
      routine,
      places: [],
      areas,
      dismissed: [],
      clock,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: "skipped:2026-03-02:lunch",
      title: "You skipped lunch",
      fix: { label: "Add a snack at 2:45pm", action: { logKind: "snack" } },
    });
  });
});

describe("noticesFor: late walks and late work", () => {
  it("warns about a tight walk, verbatim", () => {
    const hall = PlaceIdSchema.parse("00000000-0000-4000-8000-000000000003");
    const lib = PlaceIdSchema.parse("00000000-0000-4000-8000-000000000004");
    const mk = (id: typeof hall, name: string): Place => ({
      id,
      name,
      key: name.toLowerCase(),
      isHome: false,
      address: null,
      lat: null,
      lng: null,
      geocoded: false,
      source: "seen",
    });
    const items = [
      item("Class", "09:00", "10:55", { origin: imported, location: "Library" }),
      item("Lab", "11:00", "12:00", { origin: imported, location: "Hall" }),
    ];
    const out = run(items, { now: "08:00", places: [mk(lib, "Library"), mk(hall, "Hall")] });
    const late = out.find((n) => n.id.startsWith("late:"));
    expect(late).toMatchObject({
      id: "late:event:Lab", // the walk's target, not its place in the day's walks
      title: "You'd be late to Lab",
      body: "The walk to Hall takes 15 minutes, and Lab starts at 11am.",
      fix: null,
    });
  });

  const study = (over: Partial<CalendarItem> = {}) =>
    item("Study", "21:00", "23:00", { lifeAreaId: schoolId, ...over });

  it("offers to end an Orbit study block at the cutoff", () => {
    const out = run([study()]);
    expect(out[0]).toMatchObject({
      id: "runs_late:event:Study",
      title: "Study runs past 10pm",
      areaId: schoolId,
      fix: {
        label: "End it at 10pm",
        action: {
          kind: "end_event",
          itemKey: "event:Study",
          end: at("22:00"),
          logKind: "end_late",
        },
      },
    });
  });

  it("offers to end an Orbit task block at the cutoff too", () => {
    const block = study({
      key: "event:block",
      task: { id: "t1" as never, done: false, blockStart: at("21:00"), missed: false },
    });
    expect(run([block])[0]?.fix).toMatchObject({
      label: "End it at 10pm",
      action: { kind: "end_event", itemKey: "event:block", end: at("22:00") },
    });
  });

  it("offers no fix for a synced item, a cutoff already past, or a non-heavy area", () => {
    expect(run([study({ origin: imported })])[0]?.fix).toBeNull();
    expect(run([study()], { now: "22:30" })[0]?.fix).toBeNull();
    expect(run([study({ lifeAreaId: funId })])).toEqual([]);
  });

  it("compares instants by time, not by text: half a second past the cutoff offers no fix", () => {
    const nowAt = new Date(Date.parse(at("22:00")) + 500).toISOString() as Instant;
    expect(run([study()], { nowAt })[0]?.fix).toBeNull();
  });

  it("reads a cutoff after midnight as late that night: nothing runs past 1am", () => {
    const late = [study(), item("Paper", "22:00", "23:59", { lifeAreaId: schoolId })];
    expect(run(late, { routine: { heavyAfter: 60, bed: 120 } })).toEqual([]);
  });
});

describe("noticesFor: filtering", () => {
  it("drops dismissed ids", () => {
    expect(
      run(dinnerDay(null), { routine: bed0, dismissed: ["no_time:2026-03-02:dinner"] }),
    ).toEqual([]);
  });

  it("returns nothing for a day before today", () => {
    expect(run(dinnerDay(null), { routine: bed0, date: "2026-03-01" as LocalDate })).toEqual([]);
  });

  it("never puts a title in an id", () => {
    const items = [
      ...dinnerDay(null),
      item("Study", "21:00", "23:00", { lifeAreaId: schoolId, key: "event:k1" }),
    ];
    const ids = run(items, { routine: bed0 }).map((n) => n.id);
    expect(ids.length).toBeGreaterThan(1);
    expect(ids.some((id) => /Prep|Study|Rehearsal/.test(id))).toBe(false);
  });
});

describe("noticesFor: sleep", () => {
  const THU = "2026-03-05" as LocalDate; // a Thursday
  const WED = "2026-03-04" as LocalDate;
  // Bed 24:00, up 8:00 (the default): a night is Thursday's when it starts on Thursday's date.
  const party = (over: Partial<CalendarItem> = {}) =>
    item("Party", "21:00", "02:30", {
      key: "event:party",
      timing: {
        kind: "timed",
        start: at("21:00", THU),
        end: at("02:30", "2026-03-06" as LocalDate),
      },
      ...over,
    });
  const clazz = item("Class", "08:00", "09:00", {
    key: "event:class",
    timing: {
      kind: "timed",
      start: at("08:00", "2026-03-06" as LocalDate),
      end: at("09:00", "2026-03-06" as LocalDate),
    },
  });

  function sleepNotices(
    items: CalendarItem[],
    over: {
      date?: LocalDate;
      now: Instant;
      routine?: Partial<Routine>;
      sleepOverrides?: { night: LocalDate; bed: number; wake: number }[];
      dismissed?: string[];
      places?: Place[];
    },
  ) {
    const date = over.date ?? THU;
    const places = over.places ?? [];
    const routine = { ...DEFAULT_ROUTINE, ...over.routine };
    const plan = (d: LocalDate) =>
      planBasics({
        date: d,
        zone,
        items,
        routine,
        places,
        walks: [],
        overrides: [],
        nearby: items,
        sleepOverrides: (over.sleepOverrides ?? []) as never,
        now: over.now,
      });
    return noticesFor({
      date,
      zone,
      now: over.now,
      items,
      basics: plan(date),
      ahead: [...plan(addDays(date, 1)), ...plan(addDays(date, 2))],
      routine,
      places,
      areas,
      dismissed: over.dismissed ?? [],
      clock,
    }).filter((n) => n.id.startsWith("sleep-"));
  }

  it("warns on the day about a short night, naming what pushes and pulls it", () => {
    const [n] = sleepNotices([party(), clazz], { now: at("10:00", THU) });
    expect(n).toMatchObject({
      id: "sleep-short:2026-03-05",
      title: "Thursday night: about 5h 30m of sleep.",
      body: "Party ends at 2:30am and Class starts at 8am.",
      fix: null,
    });
  });

  it("warns the evening before, from 6pm, and not earlier", () => {
    const evening = sleepNotices([party(), clazz], { date: WED, now: at("18:00", WED) });
    expect(evening.map((x) => x.id)).toEqual(["sleep-short:2026-03-05"]);
    expect(sleepNotices([party(), clazz], { date: WED, now: at("17:59", WED) })).toEqual([]);
  });

  it("drops the clause for a missing name", () => {
    const fri = "2026-03-06" as LocalDate;
    const dawn = item("Flight", "04:00", "06:00", {
      key: "event:flight",
      timing: { kind: "timed", start: at("04:00", fri), end: at("06:00", fri) },
    });
    const [n] = sleepNotices([dawn], { now: at("10:00", THU) });
    expect(n).toMatchObject({
      title: "Thursday night: about 6h of sleep.",
      body: "Flight starts at 4am.",
    });
  });

  it("says nothing about a night that is not short, or already over", () => {
    expect(sleepNotices([], { now: at("10:00", THU) })).toEqual([]);
    expect(sleepNotices([party(), clazz], { now: at("09:00", "2026-03-06" as LocalDate) })).toEqual(
      [],
    );
  });

  it("shows the early start when bed moves 45+ minutes earlier", () => {
    const early = item("Lab", "06:00", "07:00", {
      key: "event:lab",
      timing: {
        kind: "timed",
        start: at("06:00", "2026-03-06" as LocalDate),
        end: at("07:00", "2026-03-06" as LocalDate),
      },
    });
    const ids = sleepNotices([early], { now: at("10:00", THU) });
    expect(ids.find((n) => n.id === "sleep-early:2026-03-05")).toMatchObject({
      title: "Early start Friday: aim for bed at 10pm.",
    });
  });

  it("skips pinned nights and dismissed ids", () => {
    const pinned = [{ night: THU, bed: 1500, wake: 1890 }];
    expect(
      sleepNotices([party(), clazz], { now: at("10:00", THU), sleepOverrides: pinned }),
    ).toEqual([]);
    expect(
      sleepNotices([party(), clazz], {
        now: at("10:00", THU),
        dismissed: ["sleep-short:2026-03-05"],
      }),
    ).toEqual([]);
  });

  it("does not call the spring-forward night short for losing an hour", () => {
    const sat = "2026-03-07" as LocalDate;
    expect(sleepNotices([], { date: sat, now: at("10:00", sat) })).toEqual([]);
  });

  it("never puts a title in an id", () => {
    const ids = sleepNotices([party(), clazz], { now: at("10:00", THU) }).map((n) => n.id);
    expect(ids.some((id) => /Party|Class/.test(id))).toBe(false);
  });
  const place = (id: string, name: string, isHome: boolean): Place => ({
    id: PlaceIdSchema.parse(id),
    name,
    key: name.toLowerCase(),
    isHome,
    address: null,
    lat: null,
    lng: null,
    geocoded: false,
    source: "seen",
  });
  const across = (
    title: string,
    date: LocalDate,
    from: string,
    toDate: LocalDate,
    to: string,
    over: Partial<CalendarItem> = {},
  ) =>
    item(title, from, to, {
      key: `event:${title}`,
      timing: { kind: "timed", start: at(from, date), end: at(to, toDate) },
      ...over,
    });

  it("names the event's own end and start, not the walk's, when walks flank the night", () => {
    const places = [
      place("00000000-0000-4000-8000-000000000001", "Home", true),
      place("00000000-0000-4000-8000-000000000003", "Hall", false),
    ];
    const fri = "2026-03-06" as LocalDate;
    const items = [
      across("Party", THU, "21:00", THU, "23:30", { location: "Hall" }),
      across("Class", fri, "07:00", fri, "08:00", { location: "Hall" }),
    ];
    const [n] = sleepNotices(items, {
      now: at("10:00", THU),
      places,
      routine: { bed: 1380, up: 420 },
    });
    expect(n?.body).toBe("Party ends at 11:30pm and Class starts at 7am.");
  });

  it("shows the early start on a spring-forward night by wall-clock bed", () => {
    const sat = "2026-03-07" as LocalDate;
    const sun = "2026-03-08" as LocalDate;
    // Usual bed 3am (after the 2am jump), up 11am; a 9am class pulls bed to 1am, 2 wall hours early.
    const out = sleepNotices([across("Class", sun, "09:00", sun, "10:00")], {
      date: sat,
      now: at("10:00", sat),
      routine: { bed: 180, up: 660 },
    });
    expect(out.map((n) => n.title)).toContain("Early start Sunday: aim for bed at 1am.");
  });

  it("shows the elapsed length of a short night across fall-back", () => {
    const sat = "2026-10-31" as LocalDate;
    const sun = "2026-11-01" as LocalDate;
    // Bed 12:30am EDT, class 6:30am EST: 6h on the wall (short), 7h slept.
    const items = [
      across("Party", sat, "20:00", sun, "00:30"),
      across("Class", sun, "06:30", sun, "07:30"),
    ];
    const [n] = sleepNotices(items, { date: sat, now: at("10:00", sat) });
    expect(n).toMatchObject({
      id: "sleep-short:2026-10-31",
      title: "Saturday night: about 7h of sleep.",
    });
  });

  it("looks ahead across year end: Dec 31 at 6pm shows the Jan 1 night", () => {
    const dec31 = "2026-12-31" as LocalDate;
    const jan1 = "2027-01-01" as LocalDate;
    const jan2 = "2027-01-02" as LocalDate;
    const items = [
      across("Party", jan1, "21:00", jan2, "02:30"),
      across("Class", jan2, "08:00", jan2, "09:00"),
    ];
    const shown = sleepNotices(items, { date: dec31, now: at("18:00", dec31) });
    expect(shown.map((n) => n.title)).toEqual(["Friday night: about 5h 30m of sleep."]);
    expect(sleepNotices(items, { date: dec31, now: at("17:59", dec31) })).toEqual([]);
  });
});
