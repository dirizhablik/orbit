import { describe, expect, it } from "vitest";
import {
  fitNew,
  matchEvent,
  shouldI,
  type AssistantContext,
  type AssistantRequest,
} from "@/modules/assistant/domain";
import { DEFAULT_ROUTINE, type Place } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, type CalendarDay } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { SlippingRow } from "@/modules/insights/domain";
import type {
  EventId,
  Instant,
  InstantRange,
  LifeAreaId,
  LocalDate,
  PlaceId,
  TaskId,
  TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";

const NY = "America/New_York" as TimeZoneId;
const FRIENDS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LifeAreaId;
const SPORT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const d = (s: string) => s as LocalDate;
const at = (date: string, time: string, zone = NY): Instant => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return wallTimeToInstant(d(date), h * 60 + m, zone);
};
const range = (date: string, from: string, to: string): InstantRange => ({
  start: at(date, from),
  end: at(date, to),
});

// Wednesday 2026-12-09, 2pm in New York.
const NOW = at("2026-12-09", "14:00");

let n = 0;
const eventId = () => `ffffffff-ffff-4fff-8fff-${String(++n).padStart(12, "0")}` as EventId;
/** A timed event from `from` on `date` to `to` on `endDate` (default `date`). */
function item(
  title: string,
  date: string,
  from: string,
  to: string,
  over: Partial<CalendarItem> & { endDate?: string } = {},
): CalendarItem {
  const { endDate = date, ...rest } = over;
  const id = eventId();
  return {
    key: `event:${id}`,
    kind: "event",
    title,
    timing: { kind: "timed", start: at(date, from), end: at(endDate, to) },
    lifeAreaId: null,
    alsoLifeAreaIds: [],
    areaGuess: null,
    origin: null,
    sourceColor: null,
    location: null,
    notes: null,
    meetingLink: null,
    busy: true,
    ref: { kind: "event", id },
    repeat: null,
    rule: null,
    firstOfSeries: false,
    overdue: false,
    task: null,
    ...rest,
  };
}
/** Calendar days holding `items`, each under the local day it starts on. */
const daysOf = (items: CalendarItem[]): CalendarDay[] => {
  const byDate = new Map<string, CalendarItem[]>();
  for (const i of items) {
    if (i.timing.kind !== "timed") continue;
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: NY }).format(
      Date.parse(i.timing.start),
    );
    byDate.set(date, [...(byDate.get(date) ?? []), i]);
  }
  return [...byDate].map(([date, timed]) => ({ date: d(date), allDay: [], timed, due: [] }));
};

const task = (title: string, over: Partial<Task> = {}): Task => ({
  id: `dddddddd-dddd-4ddd-8ddd-${String(++n).padStart(12, "0")}` as TaskId,
  title,
  lifeAreaId: null,
  estimateMinutes: 60,
  due: null,
  status: "todo",
  completedAt: null,
  source: "orbit",
  calendarSourceId: null,
  externalId: null,
  block: null,
  createdAt: "2026-01-01T00:00:00Z" as Instant,
  ...over,
});
const place = (key: string, isHome = false): Place => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` as PlaceId,
  name: key,
  key,
  isHome,
  address: null,
  lat: null,
  lng: null,
  geocoded: false,
  source: "seen",
});
const slip = (label: string, days: number): SlippingRow => ({
  id: `slip:person:${label}`,
  title: `See ${label}`,
  label,
  areaId: FRIENDS,
  days,
  minutes: 60,
  checkoffOnly: false,
  checkoff: false,
  slot: null,
});

const context = (over: Partial<AssistantContext> = {}): AssistantContext => ({
  now: NOW,
  zone: NY,
  timeFormat: "12h",
  weekStartsOn: "monday",
  days: [],
  busy: [],
  pastBusy: [],
  basics: { routine: DEFAULT_ROUTINE, places: [], walks: [], overrides: [], sleepOverrides: [] },
  tasks: [],
  slipping: [],
  people: [],
  habits: [],
  areas: [],
  me: { lead: "", bars: [], goals: [] },
  windowDays: [],
  habitDoneThisWeek: {},
  activityAreaId: null,
  ...over,
});
const request = (over: Partial<AssistantRequest> = {}): AssistantRequest => ({
  intent: "should_i",
  when: null,
  mood: null,
  activity: null,
  timesPerWeek: null,
  minutes: null,
  eventRef: null,
  ...over,
});

describe("matchEvent", () => {
  const party = { id: "a", title: "Jordan's party", start: at("2026-12-12", "21:00") };
  const planning = { id: "b", title: "Party planning meeting", start: at("2027-01-14", "10:00") };
  const gym = { id: "c", title: "Gym", start: at("2026-12-10", "18:00") };

  it("matches by shared words, the soonest first, ignoring words like 'the'", () => {
    expect(matchEvent("the party", [planning, party, gym])).toBe("a");
    expect(matchEvent("the gym", [planning, party, gym])).toBe("c");
  });

  it("falls back to meaning when no word is shared, above the unsure bar", () => {
    const titles = new Map([
      ["a", [1, 0]],
      ["c", [0, 1]],
    ]);
    expect(matchEvent("workout", [party, gym], { ref: [0.3, 1], titles })).toBe("c");
    expect(matchEvent("workout", [party, gym], { ref: [-1, 0.3], titles })).toBeNull();
  });

  it("returns null when nothing matches", () => {
    expect(matchEvent("the concert", [party, gym])).toBeNull();
  });
});

describe("shouldI", () => {
  const home = place("home", true);
  const library = place("snell library");
  const party = item("Jordan's party", "2026-12-12", "21:00", "01:00", {
    endDate: "2026-12-13",
    location: "Snell Library",
    lifeAreaId: FRIENDS,
  });
  const presentation = item("Presentation", "2026-12-13", "09:00", "10:00");
  const partyNight = context({
    days: daysOf([party, presentation]),
    basics: {
      routine: DEFAULT_ROUTINE,
      places: [home, library],
      walks: [],
      overrides: [],
      sleepOverrides: [],
    },
    slipping: [slip("Jordan", 19)],
  });

  it("asks which event when nothing matched, with no actions", () => {
    const answer = shouldI(request({ eventRef: "the concert" }), context(), null);
    expect(answer.lines).toEqual([
      `I can't find "the concert" on your calendar. Which event do you mean?`,
    ]);
    expect(answer.actions).toEqual([]);
  });

  it("goes late and leaves early to keep 7h of sleep before an early start", () => {
    const answer = shouldI(request({ eventRef: "the party" }), partyNight, party.key);
    expect(answer.lines).toEqual([
      "You can, if you go late and leave early.",
      "Next: Presentation, Sun 9am.",
      "Ending at 1am, you'd sleep 6h 45m before 8am.",
      "It's a 15m walk home.",
      "Jordan: 19 days since.",
    ]);
    // 8am wake − 7h of sleep − 15m walk home.
    expect(answer.actions[0]).toEqual({
      label: "Go from 9pm to 12:45am",
      kind: "edit_event",
      target: party.ref,
      itemKey: party.key,
      start: at("2026-12-12", "21:00"),
      end: at("2026-12-13", "00:45"),
      title: party.title,
      lifeAreaId: party.lifeAreaId,
      was: { start: at("2026-12-12", "21:00"), end: at("2026-12-13", "01:00") },
    });
  });

  it("skips an Orbit event by cancelling it and adding a follow-up task", () => {
    const answer = shouldI(request(), partyNight, party.key);
    expect(answer.actions[1]).toEqual({
      label: "Skip it",
      kind: "cancel_event",
      target: party.ref,
      itemKey: party.key,
      was: { start: at("2026-12-12", "21:00"), end: at("2026-12-13", "01:00") },
      followUp: { title: "Follow up: Jordan's party", lifeAreaId: FRIENDS },
    });
  });

  it("skips an imported event like any other: Orbit's copy goes, Google is untouched", () => {
    const imported = item("Team dinner", "2026-12-12", "19:00", "21:00", {
      origin: { provider: "google", calendarName: "Work" },
    });
    const answer = shouldI(request(), context({ days: daysOf([imported]) }), imported.key);
    expect(answer.actions).toEqual([
      {
        label: "Skip it",
        kind: "cancel_event",
        target: imported.ref,
        itemKey: imported.key,
        was: { start: at("2026-12-12", "19:00"), end: at("2026-12-12", "21:00") },
        followUp: { title: "Follow up: Team dinner", lifeAreaId: null },
      },
    ]);
  });

  it("gives a due within a day as a reason, and says yes when nothing else limits it", () => {
    const dinner = item("Board games", "2026-12-12", "18:00", "21:00");
    const essay = task("Essay", { due: { kind: "instant", at: at("2026-12-13", "09:00") } });
    const later = task("Lab report", { due: { kind: "instant", at: at("2026-12-15", "09:00") } });
    const answer = shouldI(
      request(),
      context({ days: daysOf([dinner]), tasks: [essay, later] }),
      dinner.key,
    );
    expect(answer.lines).toEqual(["You can.", "Essay: Due Sun 9am.", "It moves dinner."]);
    expect(answer.actions.map((a) => a.label)).toEqual(["Skip it"]);
  });

  it("says skip it when keeping 7h of sleep leaves less than half the event", () => {
    const late = item("Concert", "2026-12-12", "23:30", "04:00", { endDate: "2026-12-13" });
    const answer = shouldI(request(), context({ days: daysOf([late, presentation]) }), late.key);
    expect(answer.lines[0]).toBe("I'd skip it.");
    expect(answer.actions.map((a) => a.label)).toEqual(["Skip it"]);
  });

  it("says what's tight before it: running into it, or ending just before", () => {
    const meetup = item("Meetup", "2026-12-12", "14:00", "16:00");
    const linesWith = (before: CalendarItem) =>
      shouldI(request(), context({ days: daysOf([before, meetup]) }), meetup.key).lines;
    expect(linesWith(item("Shift", "2026-12-12", "12:00", "13:45"))).toContain(
      "Shift ends at 1:45pm, just before it.",
    );
    expect(linesWith(item("Practice", "2026-12-12", "13:00", "14:30"))).toContain(
      "It overlaps Practice, until 2:30pm.",
    );
    expect(linesWith(item("Shift", "2026-12-12", "12:00", "13:00")).join(" ")).not.toContain(
      "Shift",
    );
  });

  it("plans the morning's night around the evening before: a party until 1am and a 7am class keep breakfast", () => {
    // The party is only on Wednesday's day; the class is Thursday's. Without the class the night
    // runs 1am to 9am over breakfast at 8:30, so the class (which ends the night at 7am) moves it.
    const lateParty = item("Party", "2026-12-09", "22:00", "01:00", { endDate: "2026-12-10" });
    const early = item("Class", "2026-12-10", "07:00", "08:00");
    const answer = shouldI(request(), context({ days: daysOf([lateParty, early]) }), early.key);
    expect(answer.lines).toContain("It moves breakfast.");
  });

  it("counts real hours of sleep across spring-forward", () => {
    // Sunday 2027-03-14 2am skips to 3am: 8am EDT − 7h is midnight EST, minus the walk home.
    const springParty = item("Jordan's party", "2027-03-13", "21:00", "01:00", {
      endDate: "2027-03-14",
      location: "Snell Library",
    });
    const answer = shouldI(
      request(),
      context({
        now: at("2027-03-10", "14:00"),
        days: daysOf([springParty]),
        basics: {
          routine: DEFAULT_ROUTINE,
          places: [home, library],
          walks: [],
          overrides: [],
          sleepOverrides: [],
        },
      }),
      springParty.key,
    );
    expect(answer.actions[0]).toMatchObject({
      label: "Go from 9pm to 11:45pm",
      end: at("2027-03-13", "23:45"),
    });
  });
});

describe("fitNew", () => {
  // The 42 days before Wednesday 2026-12-09 (back across November's fall-back): every awake day
  // (08:00 to 23:00) busy except Tuesdays, and Thursdays in 4 of the 6 weeks.
  const pastBusy: InstantRange[] = [];
  for (let i = 1; i <= 42; i++) {
    const date = addDays(d("2026-12-09"), -i);
    const weekday = new Date(Date.parse(date)).getUTCDay();
    const freeThursday = weekday === 4 && i > 14;
    if (weekday !== 2 && !freeThursday) pastBusy.push(range(date, "08:00", "23:00"));
  }
  const bouldering = request({
    intent: "fit_new",
    activity: "Bouldering",
    timesPerWeek: 2,
    minutes: 90,
  });

  it("picks the weekday free in the most weeks and tries 3 of them from next week", () => {
    const answer = fitNew(bouldering, context({ pastBusy, activityAreaId: SPORT }));
    expect(answer.lines).toEqual([
      "Tuesdays at 3pm: free 6 of the last 6 weeks.",
      "Thursdays at 3pm: free 4 of the last 6 weeks.",
      "It would take 3h a week.",
    ]);
    expect(answer.actions).toEqual([
      {
        label: "Try 3 Tuesdays at 3pm",
        kind: "add_events",
        events: ["2026-12-15", "2026-12-22", "2026-12-29"].map((date) => ({
          title: "Bouldering",
          ...range(date, "15:00", "16:30"),
          lifeAreaId: null, // the activity's area is a guess: saving the event guesses it (and may ask)
        })),
      },
      {
        label: "Make it a habit",
        kind: "create_habit",
        title: "Bouldering",
        lifeAreaId: SPORT,
        timesPerWeek: 2,
      },
    ]);
  });

  it("keeps 3pm wall time across spring-forward and needs an area for the habit", () => {
    const answer = fitNew(bouldering, context({ now: at("2027-03-03", "14:00") }));
    const tryIt = answer.actions[0];
    expect(tryIt?.kind === "add_events" && tryIt.events.map((e) => e.start)).toEqual(
      ["2027-03-08", "2027-03-15", "2027-03-22"].map((date) => at(date, "15:00")),
    );
    expect(answer.actions.map((a) => a.label)).toEqual(["Try 3 Mondays at 3pm"]);
  });

  const triedDates = (answer: ReturnType<typeof fitNew>) => {
    const tryIt = answer.actions[0];
    return tryIt?.kind === "add_events" ? tryIt.events.map((e) => e.start) : [];
  };

  it("skips a proposed date that is already busy, across the new year", () => {
    const busy = [range("2026-12-22", "15:30", "17:00")];
    const answer = fitNew(bouldering, context({ pastBusy, busy, activityAreaId: SPORT }));
    expect(triedDates(answer)).toEqual(
      ["2026-12-15", "2026-12-29", "2027-01-05"].map((date) => at(date, "15:00")),
    );
    expect(answer.actions[0]?.label).toBe("Try 3 Tuesdays at 3pm");
  });

  it("tries fewer, and says so, when the next 4 weeks are mostly busy then", () => {
    const busy = ["2026-12-15", "2026-12-22", "2026-12-29"].map((date) =>
      range(date, "16:00", "20:00"),
    );
    const answer = fitNew(bouldering, context({ pastBusy, busy }));
    expect(triedDates(answer)).toEqual([at("2027-01-05", "15:00")]);
    expect(answer.actions[0]?.label).toBe("Try 1 Tuesday at 3pm");
    expect(answer.lines.at(-1)).toBe("Only 1 Tuesday at 3pm is free in the next 4 weeks.");
  });

  it("starts next week on the user's week start", () => {
    const onlySundays = Array.from({ length: 42 }, (_, i) => addDays(d("2026-12-09"), -i - 1))
      .filter((date) => new Date(Date.parse(date)).getUTCDay() !== 0)
      .map((date) => range(date, "08:00", "23:00"));
    const first = (weekStartsOn: "monday" | "sunday") =>
      triedDates(fitNew(bouldering, context({ pastBusy: onlySundays, weekStartsOn })))[0];
    expect(first("sunday")).toBe(at("2026-12-13", "15:00"));
    expect(first("monday")).toBe(at("2026-12-20", "15:00"));
  });

  // Every one of the last 42 days busy from `from` to `to`.
  const everyDay = (from: string, to: string) =>
    Array.from({ length: 42 }, (_, i) => range(addDays(d("2026-12-09"), -i - 1), from, to));
  const firstLine = (answer: ReturnType<typeof fitNew>) => answer.lines[0];

  it("says so when no week had the time free", () => {
    const answer = fitNew(bouldering, context({ pastBusy: everyDay("08:00", "23:00") }));
    expect(answer.lines).toEqual(["None of the last 6 weeks had 1h 30m free."]);
    expect(answer.actions).toEqual([]);
  });

  it("never starts before wake or after the heavy-work cutoff less the length", () => {
    // 06:00-08:00 is free but before wake (08:00).
    const morning = [...everyDay("00:00", "06:00"), ...everyDay("08:00", "24:00")];
    expect(firstLine(fitNew(bouldering, context({ pastBusy: morning })))).toBe(
      "None of the last 6 weeks had 1h 30m free.",
    );
    // 20:30 is the last start that ends by 22:00; 21:00 would end past it.
    const late = (from: string) =>
      fitNew(bouldering, context({ pastBusy: everyDay("00:00", from) }));
    expect(firstLine(late("20:30"))).toBe("Mondays at 8:30pm: free 6 of the last 6 weeks.");
    expect(firstLine(late("21:00"))).toBe("None of the last 6 weeks had 1h 30m free.");
  });

  it("breaks a tie at the middle of the awake day, else the earliest start (no 1pm or 5pm rule)", () => {
    const early = { ...DEFAULT_ROUTINE, up: 420, heavyAfter: 1260 }; // awake 07:00-21:00: middle 14:00
    const basics = { ...context().basics, routine: early };
    expect(firstLine(fitNew(bouldering, context({ basics })))).toBe(
      "Mondays at 2pm: free 6 of the last 6 weeks.",
    );
    // Nothing free from the middle on: the earliest start wins.
    const mornings = context({ basics, pastBusy: everyDay("13:00", "24:00") });
    expect(firstLine(fitNew(bouldering, mornings))).toBe(
      "Mondays at 7am: free 6 of the last 6 weeks.",
    );
  });

  it("stops an early riser's day at the heavy-work cutoff (11:00), not at bed", () => {
    // Up 04:00, heavy work until 11:00, bed 20:00: awake 04:00-11:00, middle 07:30.
    const riser = { ...DEFAULT_ROUTINE, up: 240, heavyAfter: 660, bed: 1200 };
    const basics = { ...context().basics, routine: riser };
    expect(firstLine(fitNew(bouldering, context({ basics })))).toBe(
      "Mondays at 7:30am: free 6 of the last 6 weeks.",
    );
    // 09:30 ends right at 11:00; from 10:00 on, an hour and a half would pass it.
    const until = (to: string) => context({ basics, pastBusy: everyDay("00:00", to) });
    expect(firstLine(fitNew(bouldering, until("09:30")))).toBe(
      "Mondays at 9:30am: free 6 of the last 6 weeks.",
    );
    expect(firstLine(fitNew(bouldering, until("10:00")))).toBe(
      "None of the last 6 weeks had 1h 30m free.",
    );
  });

  it("follows a night shift's awake day across midnight", () => {
    // Up 15:00, no heavy work after 05:00: awake 15:00-05:00, middle 22:00.
    const shift = { ...DEFAULT_ROUTINE, up: 900, bed: 420, heavyAfter: 300 };
    const basics = { ...context().basics, routine: shift };
    expect(firstLine(fitNew(bouldering, context({ basics })))).toBe(
      "Mondays at 10pm: free 6 of the last 6 weeks.",
    );
    // Evenings busy: the early morning (00:00-05:00) is still awake time.
    const nights = context({ basics, pastBusy: everyDay("15:00", "24:00") });
    expect(firstLine(fitNew(bouldering, nights))).toBe(
      "Mondays at 12am: free 6 of the last 6 weeks.",
    );
  });
});
