import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE, type BasicOverride, type SleepBasic } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import {
  historyWeeks,
  patternsFor,
  type LogEntry,
  type Pattern,
  type PatternInput,
  type Span,
} from "@/modules/insights/domain";
import type { Person } from "@/modules/life-areas/domain";
import {
  canonicalInstant,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type PersonId,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

const UTC = "UTC" as TimeZoneId;
const NEW_YORK = "America/New_York" as TimeZoneId;
const ALPHA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const BETA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const d = (s: string) => s as LocalDate;

// Thursday; Monday weeks: full weeks start 2026-10-12 … 2026-11-30, this week 2026-12-07.
const TODAY = d("2026-12-10");
const WEEKS = historyWeeks(TODAY, "monday");
const weekDay = (week: number, offset = 0) => addDays(WEEKS[week]!.start, offset);

let n = 0;
/** A timed event from `startMinute` lasting `minutes`, split at local midnights like `spansOf`. */
function event(
  date: LocalDate,
  startMinute: number,
  minutes: number,
  area: LifeAreaId | null = ALPHA,
  title = "Zebra meeting",
  zone: TimeZoneId = UTC,
): Span[] {
  const key = `event:${++n}`;
  const out: Span[] = [];
  let day = date;
  let from = startMinute;
  let left = minutes;
  while (left > 0) {
    const take = Math.min(left, 1440 - from);
    const start = wallTimeToInstant(day, from, zone);
    const end =
      from + take === 1440
        ? wallTimeToInstant(addDays(day, 1), 0, zone)
        : wallTimeToInstant(day, from + take, zone);
    out.push({
      key,
      title,
      lifeAreaId: area,
      alsoLifeAreaIds: [],
      busy: true,
      kind: "event",
      start,
      end,
      date: day,
    });
    left -= take;
    day = addDays(day, 1);
    from = 0;
  }
  return out;
}

// One short event in the oldest week: enough history, and no rule fires on it.
const GATE = event(weekDay(0, 1), 600, 30, BETA, "Gate");

const base: PatternInput = {
  zone: UTC,
  today: TODAY,
  now: "2026-12-10T18:00:00.000Z" as Instant,
  weeks: WEEKS,
  spans: GATE,
  areas: [
    { id: ALPHA, name: "Alpha" },
    { id: BETA, name: "Beta" },
  ],
  completed: [],
  people: [],
  routine: DEFAULT_ROUTINE,
  overrides: [],
  nights: [],
  log: [],
};

const run = (over: Partial<PatternInput>) => patternsFor({ ...base, ...over });
const find = (patterns: Pattern[], id: string) => patterns.find((p) => p.id === id);
/** `minutes` of `area` in each listed week, as one or more 600-minute events. */
function weekly(area: LifeAreaId, weeks: number[], minutes: number): Span[] {
  return weeks.flatMap((w) => {
    const out: Span[] = [];
    for (let left = minutes, day = 0; left > 0; left -= 600, day++)
      out.push(...event(weekDay(w, day), 480, Math.min(600, left), area));
    return out;
  });
}

let t = 0;
function task(completedAt: string, due: Task["due"] = null): Task {
  return {
    id: `00000000-0000-4000-8000-${String(++t).padStart(12, "0")}` as TaskId,
    title: "Secret task",
    lifeAreaId: null,
    estimateMinutes: null,
    due,
    status: "done",
    completedAt: completedAt as Instant,
    source: "orbit",
    calendarSourceId: null,
    externalId: null,
    block: null,
    createdAt: "2026-10-01T00:00:00.000Z" as Instant,
  };
}
const dueOn = (date: string): Task["due"] => ({ kind: "date", date: d(date), timeZone: UTC });

const sam: Person = {
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as PersonId,
  lifeAreaId: BETA,
  name: "Sam" as Person["name"],
  everyDays: 7,
  lastSeenOn: null,
  createdAt: "2026-10-01T00:00:00.000Z" as Instant,
};

const skip = (date: string, meal: BasicOverride["meal"]): BasicOverride => ({
  date: d(date),
  meal,
  skipped: true,
  movedMinute: null,
});
const log = (kind: string, weekday: number, outcome: LogEntry["outcome"], times = 1): LogEntry[] =>
  Array.from({ length: times }, () => ({ kind, weekday, outcome }));

describe("patternsFor: history", () => {
  it("is empty for a brand-new user", () => {
    expect(run({ spans: [], log: log("habit_slot", 5, "dismissed", 5) })).toEqual([]);
  });
  it("is empty with 1 full week of history", () => {
    expect(
      run({ spans: event(weekDay(7, 2), 600, 60), log: log("habit_slot", 5, "dismissed", 5) }),
    ).toEqual([]);
  });
  it("counts completed tasks as history", () => {
    const patterns = run({
      spans: [],
      completed: [task("2026-11-24T10:00:00.000Z")],
      log: log("habit_slot", 5, "dismissed", 3),
    });
    expect(patterns.map((p) => p.id)).toEqual(["no:habit_slot:5"]);
  });
});

describe("crowded", () => {
  const busy = [5, 6, 7];
  it("fires when an area drops under half its usual in each of the busiest weeks", () => {
    const spans = [
      ...GATE,
      ...weekly(ALPHA, [0, 1, 2, 3, 4], 600),
      ...weekly(ALPHA, busy, 60),
      ...weekly(BETA, busy, 1200),
    ];
    expect(find(run({ spans }), `crowded:${ALPHA}`)).toEqual({
      id: `crowded:${ALPHA}`,
      text: "In your busiest weeks, Alpha drops to almost nothing.",
      evidence: "3 of your 3 busiest weeks had under half your usual Alpha hours.",
      source: "From 8 weeks of your calendar",
      strength: expect.closeTo(1 - 60 / 330, 5),
    });
  });
  it("busiest weeks rank by real time, not by area sums", () => {
    const GAMMA = "99999999-9999-4999-8999-999999999999" as LifeAreaId;
    // Weeks 5-7: 2h each in 3 areas (2h real, 6h of area sums); weeks 2-4: 3h of one area.
    const triple = busy.flatMap((w) =>
      event(weekDay(w, 0), 480, 120, ALPHA).map((s) => ({ ...s, alsoLifeAreaIds: [BETA, GAMMA] })),
    );
    const spans = [...GATE, ...weekly(BETA, [2, 3, 4], 180), ...triple];
    expect(find(run({ spans }), `crowded:${ALPHA}`)?.evidence).toBe(
      "3 of your 3 busiest weeks had under half your usual Alpha hours.",
    );
  });
  it("stays quiet at exactly half", () => {
    // usual = (3 × 600 + 3 × 200) / 6 = 400; 200 is not under 200
    const spans = [
      ...GATE,
      ...weekly(ALPHA, [0, 1, 2, 3, 4], 600),
      ...weekly(ALPHA, busy, 200),
      ...weekly(BETA, busy, 1200),
    ];
    expect(find(run({ spans }), `crowded:${ALPHA}`)).toBeUndefined();
  });
});

describe("trend", () => {
  it("growing", () => {
    const spans = [...GATE, ...weekly(ALPHA, [2, 3, 4], 300), ...weekly(ALPHA, [5, 6, 7], 600)];
    expect(find(run({ spans }), `trend:${ALPHA}`)).toEqual({
      id: `trend:${ALPHA}`,
      text: "Alpha is growing: 10h a week lately, up from 5h.",
      evidence: "Last 3 weeks compared with the 3 before.",
      source: "From 8 weeks of your calendar",
      strength: 0.5,
    });
  });
  it("fading", () => {
    const spans = [...GATE, ...weekly(ALPHA, [2, 3, 4], 600), ...weekly(ALPHA, [5, 6, 7], 300)];
    expect(find(run({ spans }), `trend:${ALPHA}`)?.text).toBe(
      "Alpha is fading: 5h a week lately, down from 10h.",
    );
  });
  it("needs 50%", () => {
    const spans = [...GATE, ...weekly(ALPHA, [2, 3, 4], 300), ...weekly(ALPHA, [5, 6, 7], 440)];
    expect(find(run({ spans }), `trend:${ALPHA}`)).toBeUndefined();
  });
  it("needs 2 hours a week", () => {
    const spans = [...GATE, ...weekly(ALPHA, [2, 3, 4], 100), ...weekly(ALPHA, [5, 6, 7], 210)];
    expect(find(run({ spans }), `trend:${ALPHA}`)).toBeUndefined();
  });
  it("needs the earlier 3 weeks inside the history", () => {
    // History starts 3 weeks ago: "up from 0h" would not be true.
    const spans = weekly(ALPHA, [5, 6, 7], 600);
    expect(find(run({ spans }), `trend:${ALPHA}`)).toBeUndefined();
  });
});

describe("when", () => {
  const mornings = (count: number) =>
    Array.from({ length: count }, (_, i) => event(weekDay(i + 1, 2), 540, 60)).flat();
  it("fires at 70% in one bucket over 5 events", () => {
    const spans = [...GATE, ...mornings(4), ...event(weekDay(6, 3), 1080, 60)];
    expect(find(run({ spans }), `when:${ALPHA}`)).toEqual({
      id: `when:${ALPHA}`,
      text: "You do most of your Alpha in the morning.",
      evidence: "80% of your Alpha hours in the last 8 weeks.",
      source: "From 8 weeks of your calendar",
      strength: 0.8,
    });
  });
  it("counts a two-area event fully under each, so the also-area gets the morning share", () => {
    // Beta mornings: 4 shared events (60m each) + the 30m gate = 270 of 360.
    const shared = mornings(4).map((s) => ({ ...s, lifeAreaId: ALPHA, alsoLifeAreaIds: [BETA] }));
    const spans = [...GATE, ...shared, ...event(weekDay(6, 3), 1080, 90, BETA)];
    expect(find(run({ spans }), `when:${BETA}`)?.strength).toBe(0.75);
  });
  it("needs 5 events", () => {
    expect(find(run({ spans: [...GATE, ...mornings(4)] }), `when:${ALPHA}`)).toBeUndefined();
  });
  it("needs 70%", () => {
    const evenings = [...event(weekDay(6, 3), 1080, 60), ...event(weekDay(7, 3), 1080, 60)];
    expect(
      find(run({ spans: [...GATE, ...mornings(3), ...evenings] }), `when:${ALPHA}`),
    ).toBeUndefined();
  });
});

describe("finish", () => {
  const at = (count: number, time: string) =>
    Array.from({ length: count }, (_, i) => task(`${weekDay(i, 1)}T${time}:00.000Z`));
  it("fires at 60% of 8 check-offs", () => {
    const completed = [...at(5, "21:30"), ...at(3, "10:00")];
    expect(find(run({ completed }), "finish")).toEqual({
      id: "finish",
      text: "You check off most tasks at night.",
      evidence: "5 of your last 8 check-offs.",
      source: "From your tasks",
      strength: 0.625,
    });
  });
  it("needs 8 check-offs", () => {
    expect(find(run({ completed: at(7, "21:30") }), "finish")).toBeUndefined();
  });
  it("needs 60%", () => {
    const completed = [...at(4, "21:30"), ...at(4, "10:00")];
    expect(find(run({ completed }), "finish")).toBeUndefined();
  });
});

describe("deadline", () => {
  const close = [
    task("2026-11-03T10:00:00.000Z", dueOn("2026-11-03")),
    task("2026-11-09T10:00:00.000Z", dueOn("2026-11-10")),
    // Due at 03:00 UTC on the 18th: still the 17th in New York, the day it was done.
    task("2026-11-17T20:00:00.000Z", {
      kind: "instant",
      at: "2026-11-18T03:00:00.000Z" as Instant,
    }),
  ];
  const early = [
    task("2026-11-20T10:00:00.000Z", dueOn("2026-11-25")),
    task("2026-11-21T10:00:00.000Z", dueOn("2026-11-28")),
  ];
  it("fires when most are done on the due day or the day before", () => {
    expect(find(run({ zone: NEW_YORK, completed: [...close, ...early] }), "deadline")).toEqual({
      id: "deadline",
      text: "You finish tasks close to their deadline.",
      evidence: "3 of your last 5 were done on the due day or the day before.",
      source: "From your tasks",
      strength: 0.6,
    });
  });
  it("needs 5 tasks with a due date", () => {
    const completed = [...close, early[0]!, task("2026-11-22T10:00:00.000Z")];
    expect(find(run({ zone: NEW_YORK, completed }), "deadline")).toBeUndefined();
  });
  it("needs a majority", () => {
    const completed = [
      ...close.slice(0, 2),
      ...early,
      task("2026-11-23T10:00:00.000Z", dueOn("2026-11-29")),
    ];
    expect(find(run({ zone: NEW_YORK, completed }), "deadline")).toBeUndefined();
  });
});

describe("person", () => {
  const seen = (date: string, title = "Coffee with Sam") => event(d(date), 600, 60, BETA, title);
  it("fires with 3 sightings", () => {
    const spans = [
      ...GATE,
      ...seen("2026-11-02"),
      ...seen("2026-11-02", "Lunch, Sam"),
      ...seen("2026-11-12"),
      ...seen("2026-11-22"),
    ];
    expect(find(run({ spans, people: [sam] }), `person:${sam.id}`)).toEqual({
      id: `person:${sam.id}`,
      text: "You see Sam about every 10 days.",
      evidence: "You wanted every 7 days.",
      source: "From 8 weeks of your calendar",
      strength: expect.closeTo(0.3, 5),
    });
  });
  it("needs 3 sightings, past ones only", () => {
    const spans = [
      ...GATE,
      ...seen("2026-11-02"),
      ...seen("2026-11-12"),
      ...seen("2026-11-22", "Samuel"),
      ...seen("2026-12-11"),
    ];
    expect(find(run({ spans, people: [sam] }), `person:${sam.id}`)).toBeUndefined();
  });
});

describe("late", () => {
  const night = (date: string, hours: number, zone: TimeZoneId = NEW_YORK): SleepBasic => {
    const start = wallTimeToInstant(d(date), 1380, zone); // bed 23:00
    return {
      kind: "sleep",
      key: `${d(date)}:sleep`,
      night: d(date),
      start,
      end: canonicalInstant(Date.parse(start) + hours * 3_600_000),
      usual: { bed: 1380, wake: 1860 },
      moved: false,
      short: true,
      pinned: false,
      past: true,
      after: "Secret party",
      afterAt: null,
      beforeAt: null,
      before: "Secret class",
    };
  };
  const four = [
    night("2026-11-20", 5),
    night("2026-11-27", 5.5),
    night("2026-12-03", 4.5),
    night("2026-12-05", 3.5),
  ];
  it("counts past nights planned under 6h in the last 4 weeks", () => {
    expect(find(run({ zone: NEW_YORK, nights: four }), "late")).toEqual({
      id: "late",
      text: "4 nights in the last 4 weeks were planned under 6h of sleep.",
      evidence: "Shortest: Saturday, about 3h 30m.",
      source: "From your calendar and routine",
      strength: 4 / 28,
    });
  });
  it("uses the target minus 2h when the target is under 8h", () => {
    const routine = { ...DEFAULT_ROUTINE, bed: 1380, up: 1380 + 360 - 1440 }; // 6h target
    const nights = [night("2026-11-20", 3.5), night("2026-12-03", 3.9), night("2026-12-05", 4.5)];
    expect(find(run({ zone: NEW_YORK, routine, nights }), "late")?.text).toBe(
      "2 nights in the last 4 weeks were planned under 4h of sleep.",
    );
  });
  it("skips nights older than 4 weeks, unfinished ones, and long ones", () => {
    const nights = [
      night("2026-11-05", 4), // more than 4 weeks ago
      night("2026-12-10", 4), // tonight, not slept yet
      night("2026-12-03", 7),
      night("2026-12-05", 4),
    ];
    expect(find(run({ zone: NEW_YORK, nights }), "late")).toBeUndefined();
  });
  it("needs 2 nights", () => {
    expect(find(run({ zone: NEW_YORK, nights: four.slice(0, 1) }), "late")).toBeUndefined();
  });
  it("judges a night by its wall-clock length, so spring-forward is not short for losing an hour", () => {
    const today = d("2026-03-12");
    const weeks = historyWeeks(today, "monday");
    const over = {
      zone: NEW_YORK,
      spans: event(addDays(weeks[0]!.start, 1), 600, 30, BETA, "Gate"), // enough history
      today,
      now: "2026-03-12T18:00:00.000Z" as Instant,
      weeks,
    };
    const wall = (date: string, bed: number, wake: number, wakeDate = date): SleepBasic => ({
      ...night(date, 5),
      start: wallTimeToInstant(d(date), bed, NEW_YORK),
      end: wallTimeToInstant(d(wakeDate), wake, NEW_YORK),
    });
    const normal = wall("2026-03-03", 1380, 1380 + 330 - 1440, "2026-03-04"); // 5h30m
    // 23:00 to 05:30 across the jump: 6h30m on the wall, 5h30m elapsed (target 8h, under 6h).
    const lost = wall("2026-03-07", 1380, 330, "2026-03-08");
    expect(find(run({ ...over, nights: [normal, lost] }), "late")).toBeUndefined();
    // 23:00 to 04:30: 5h30m on the wall, 4h30m elapsed.
    const short = wall("2026-03-07", 1380, 270, "2026-03-08");
    expect(find(run({ ...over, nights: [normal, short] }), "late")?.text).toBe(
      "2 nights in the last 4 weeks were planned under 6h of sleep.",
    );
  });
  it("is silent without nights, as when a Sleep event in an off area owns every night", () => {
    const spans = [...GATE, ...event(d("2026-12-03"), 1380, 480, ALPHA, "Sleep", NEW_YORK)];
    expect(find(run({ zone: NEW_YORK, spans, nights: [] }), "late")).toBeUndefined();
  });
});

describe("meals", () => {
  it("counts this week's skips and the weekday that repeats", () => {
    const overrides = [
      skip("2026-12-07", "breakfast"),
      skip("2026-12-07", "lunch"),
      skip("2026-12-09", "dinner"),
      skip("2026-12-04", "lunch"), // last week
      { ...skip("2026-12-08", "lunch"), skipped: false, movedMinute: 780 },
    ];
    expect(find(run({ overrides }), "meals")).toEqual({
      id: "meals",
      text: "You skipped 3 meals this week.",
      evidence: "Most often on Mondays.",
      source: "From your meals",
      strength: 3 / 12,
    });
  });
  it("omits the weekday when none repeats", () => {
    const overrides = [skip("2026-12-07", "lunch"), skip("2026-12-08", "lunch")];
    expect(find(run({ overrides }), "meals")?.evidence).toBe("");
  });
  it("needs 2 skips", () => {
    expect(find(run({ overrides: [skip("2026-12-07", "lunch")] }), "meals")).toBeUndefined();
  });
});

describe("no", () => {
  it("fires on 3 dismissals and no yes for one kind on one weekday", () => {
    expect(find(run({ log: log("habit_slot", 5, "dismissed", 3) }), "no:habit_slot:5")).toEqual({
      id: "no:habit_slot:5",
      text: "You turn down habit suggestions for Fridays.",
      evidence: "3 of 3 times.",
      source: "From what you said yes to",
      strength: 1,
    });
  });
  it("names each kind; ignored answers count as times", () => {
    const entries = [...log("end_late", 0, "dismissed", 3), ...log("end_late", 0, "ignored")];
    expect(find(run({ log: entries }), "no:end_late:0")).toMatchObject({
      text: "You turn down end-early suggestions for Sundays.",
      evidence: "3 of 4 times.",
      strength: 0.75,
    });
  });
  it("stays quiet under 3, after a yes, and for Track it?", () => {
    const entries = [
      ...log("meal_fix", 2, "dismissed", 2),
      ...log("snack", 3, "dismissed", 3),
      ...log("snack", 3, "accepted"),
      ...log("habit_track", 4, "dismissed", 5),
      ...log("constructor", 4, "dismissed", 5),
    ];
    expect(run({ log: entries }).filter((p) => p.id.startsWith("no:"))).toEqual([]);
  });
});

describe("ranking and wording", () => {
  const everything: Partial<PatternInput> = {
    spans: [
      ...GATE,
      ...weekly(ALPHA, [0, 1, 2, 3, 4], 600),
      ...weekly(ALPHA, [5, 6, 7], 60),
      ...weekly(BETA, [5, 6, 7], 1200),
      ...event(d("2026-11-02"), 600, 60, BETA, "Coffee with Sam"),
      ...event(d("2026-11-12"), 600, 60, BETA, "Coffee with Sam"),
      ...event(d("2026-11-22"), 600, 60, BETA, "Coffee with Sam"),
    ],
    people: [sam],
    overrides: [skip("2026-12-07", "breakfast"), skip("2026-12-07", "lunch")],
    log: [...log("habit_slot", 5, "dismissed", 3), ...log("snack", 1, "dismissed", 3)],
  };
  it("returns at most 5, strongest first", () => {
    const patterns = run(everything);
    expect(patterns).toHaveLength(5);
    const strengths = patterns.map((p) => p.strength);
    expect(strengths).toEqual([...strengths].sort((a, b) => b - a));
    expect(patterns.map((p) => p.id).slice(0, 2)).toEqual(["no:habit_slot:5", "no:snack:1"]);
  });
  it("says nothing but area names, the person's name, numbers, weekdays and time words", () => {
    // Remove every word a rule may fill in; what remains must be template words only.
    const fills =
      /Alpha|Beta|Sam|\d+([.:]\d+)?(%|h|m|am|pm)?|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday/g;
    const template = new Set(
      [
        "In your busiest weeks, drops to almost nothing.",
        "of your busiest weeks had under half your usual hours.",
        "is growing: a week lately, up from fading: down",
        "Last weeks compared with the before.",
        "You do most of your in the morning afternoon evening at night",
        "You see about every days. You wanted",
        "You skipped meals this week. Most often on s.",
        "You turn down habit snack meal end-early suggestions for times.",
        ".", // a number at the end of a sentence leaves its full stop
      ]
        .join(" ")
        .split(/\s+/),
    );
    const patterns = run({ ...everything, log: [] }).concat(run(everything));
    expect(patterns.length).toBeGreaterThan(5);
    for (const p of patterns)
      for (const word of `${p.text} ${p.evidence}`.replace(fills, " ").split(/\s+/).filter(Boolean))
        expect(template, `${p.id}: "${word}"`).toContain(word);
  });
});
