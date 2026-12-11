import { describe, expect, it } from "vitest";
import {
  invertWrites,
  occurrences,
  planSeriesEdit,
  planStopSeries,
  type EventTiming,
  type RepeatRule,
  type SeriesEdit,
  type SeriesFields,
  type SeriesWrite,
  type Weekday,
} from "@/modules/events/domain";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import {
  EventIdSchema,
  LocalDateSchema,
  canonicalInstant,
  type EventId,
} from "@/modules/shared/domain";
import { instant, zone } from "../fixtures";

const ny = zone("America/New_York");
const never = { kind: "never" } as const;
const DAY_MS = 86_400_000;
const date = (value: string) => LocalDateSchema.parse(value);

let next = 0;
const newEventId = () =>
  EventIdSchema.parse(`00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`);

const timed = (start: string, end: string): EventTiming => ({
  kind: "timed",
  start: instant(start),
  end: instant(end),
  timeZone: ny,
});
const allDay = (startDate: string, endDate: string): EventTiming => ({
  kind: "all_day",
  startDate: date(startDate),
  endDate: date(endDate),
});
const daily: RepeatRule = { freq: "daily", interval: 1, end: never };
const weekly = (days: Weekday[]): RepeatRule => ({
  freq: "weekly",
  interval: 1,
  days,
  weekStart: "MO",
  end: never,
});

function row(title: string, timing: EventTiming, extra: Partial<StoredEvent> = {}): StoredEvent {
  return {
    id: newEventId(),
    timing,
    title,
    notes: null,
    location: null,
    meetingLink: null,
    busy: true,
    cancelled: false,
    lifeAreaId: null,
    alsoLifeAreaId: null,
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    createdAt: instant("2026-11-01T00:00:00Z"),
    updatedAt: instant("2026-11-01T00:00:00Z"),
    ...extra,
  };
}
const series = (title: string, timing: EventTiming, rule: RepeatRule) =>
  row(title, timing, { rule });
const exception = (
  of: StoredEvent,
  originalStart: string,
  timing: EventTiming,
  extra: Partial<StoredEvent> = {},
) =>
  row(of.title, timing, {
    recurringEventId: of.id,
    originalStart: originalStart.length === 10 ? date(originalStart) : instant(originalStart),
    ...extra,
  });

/** The occurrence as the series generates it. */
function occurrenceAt(s: StoredEvent, originalStart: string) {
  const at = Date.parse(originalStart);
  const range = { start: canonicalInstant(at - DAY_MS), end: canonicalInstant(at + 2 * DAY_MS) };
  const found = occurrences({ timing: s.timing, rule: s.rule! }, range, ny).find(
    (o) => o.originalStart === originalStart,
  );
  if (!found) throw new Error(`no occurrence at ${originalStart}`);
  return found;
}

function plan(
  s: StoredEvent,
  exceptions: StoredEvent[],
  chosenStart: string,
  change: SeriesEdit["change"],
) {
  return planSeriesEdit({
    series: s,
    exceptions,
    chosen: occurrenceAt(s, chosenStart),
    change,
    scope: "all",
    newId: () => {
      throw new Error("All events inserts nothing");
    },
  });
}

const NEW_ID = EventIdSchema.parse("00000000-0000-4000-8000-999999999999");
function follow(
  s: StoredEvent,
  exceptions: StoredEvent[],
  chosenStart: string,
  change: SeriesEdit["change"],
) {
  return planSeriesEdit({
    series: s,
    exceptions,
    chosen: occurrenceAt(s, chosenStart),
    change,
    scope: "following",
    newId: () => NEW_ID,
  });
}
/** The row a split inserts: `from`'s fields as a new series. */
function inserted(from: StoredEvent, extra: Partial<StoredEvent>) {
  const {
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = {
    ...from,
    id: NEW_ID,
    cancelled: false,
    recurringEventId: null,
    originalStart: null,
    ...extra,
  };
  return rest;
}
function stop(
  s: StoredEvent,
  exceptions: StoredEvent[],
  chosenStart: string,
  fields: SeriesFields = {},
) {
  return planStopSeries({
    series: s,
    exceptions,
    chosen: occurrenceAt(s, chosenStart),
    fields,
    newId: NEW_ID,
  });
}
const until = (value: string) => ({ kind: "until", until: instant(value) }) as const;

// New York, EST (UTC-5) until 2027-03-14. Dec 1 2026 is a Tuesday.
const sleep = series(
  "Sleep",
  timed("2026-12-02T03:45:00Z", "2026-12-02T12:15:00Z"), // 10:45pm-7:15am
  daily,
);
const sleepLater = timed("2026-12-09T04:30:00Z", "2026-12-09T12:15:00Z"); // Dec 8, 11:30pm
const sleepMoved = timed("2026-12-02T04:30:00Z", "2026-12-02T12:15:00Z");

const klass = series(
  "Class",
  timed("2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z"), // Mon 10-11am
  weekly(["MO", "WE", "FR"]),
);
const classMonday = exception(
  klass,
  "2026-12-14T15:00:00Z",
  timed("2026-12-14T15:30:00Z", "2026-12-14T16:30:00Z"),
);
const classCancelled = exception(
  klass,
  "2026-12-16T15:00:00Z",
  timed("2026-12-16T15:00:00Z", "2026-12-16T16:00:00Z"),
  { cancelled: true },
);

const monthlyTiming = timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z"); // Tue 9-10am
const rent = series("Rent", monthlyTiming, {
  freq: "monthly",
  interval: 1,
  on: { kind: "day" },
  end: never,
});
const club = series("Club", monthlyTiming, {
  freq: "monthly",
  interval: 1,
  on: { kind: "weekday", nth: 2, day: "TU" },
  end: never,
});

const trash = series("Trash", allDay("2026-12-08", "2026-12-09"), weekly(["TU"]));

describe("planSeriesEdit, All events", () => {
  it("a time change moves the series start to the new wall time and keeps it across DST", () => {
    const writes = plan(sleep, [], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    expect(writes).toEqual([{ op: "update", id: sleep.id, fields: { timing: sleepMoved } }]);

    const june8 = { start: instant("2027-06-08T04:00:00Z"), end: instant("2027-06-09T04:00:00Z") };
    const june = occurrences({ timing: sleepMoved, rule: daily }, june8, ny);
    expect(june.at(-1)?.timing).toEqual(timed("2027-06-09T03:30:00Z", "2027-06-09T11:15:00Z"));
  });

  it("a new timing in another zone is read as wall time in the series' zone", () => {
    const inLosAngeles = { ...sleepLater, timeZone: zone("America/Los_Angeles") };
    const writes = plan(sleep, [], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: inLosAngeles },
    });
    expect(writes).toEqual([{ op: "update", id: sleep.id, fields: { timing: sleepMoved } }]);
  });

  it("a later time keeps a timed UNTIL's last date", () => {
    const until = { kind: "until", until: instant("2026-12-20T03:45:00Z") } as const;
    const s = series("Sleep", sleep.timing, { ...daily, end: until });
    const writes = plan(s, [], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: s.id,
        fields: {
          timing: sleepMoved,
          rule: { ...daily, end: { kind: "until", until: instant("2026-12-20T04:59:59Z") } },
        },
      },
    ]);
  });

  it("a weekly day move changes only the dragged weekday", () => {
    const friday = exception(
      klass,
      "2026-12-18T15:00:00Z",
      timed("2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
      { title: "Lab" },
    );
    const writes = plan(klass, [classMonday, friday], "2026-12-11T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-12T15:00:00Z", "2026-12-12T16:00:00Z") },
    });
    expect(writes).toEqual([
      { op: "update", id: klass.id, fields: { rule: weekly(["MO", "WE", "SA"]) } },
      {
        op: "update",
        id: friday.id,
        fields: {
          originalStart: instant("2026-12-19T15:00:00Z"),
          timing: timed("2026-12-19T15:00:00Z", "2026-12-19T16:00:00Z"),
        },
      },
    ]);
  });

  it("a day move onto a day in the rule merges, dropping that day's exceptions", () => {
    const friday = exception(
      klass,
      "2026-12-18T15:00:00Z",
      timed("2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
      { title: "Lab" },
    );
    const writes = plan(klass, [classMonday, friday], "2026-12-11T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z") },
    });
    expect(writes).toEqual([
      { op: "update", id: klass.id, fields: { rule: weekly(["MO", "WE"]) } },
      { op: "delete", id: friday.id },
    ]);
  });

  it("a dragged start weekday moves the start to the first date the new rule produces", () => {
    const writes = plan(klass, [], "2026-12-07T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: klass.id,
        fields: {
          timing: timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"),
          rule: weekly(["TU", "WE", "FR"]),
        },
      },
    ]);
  });

  it("monthly on day 8 moved to the 10th becomes on the 10th", () => {
    const february = exception(
      rent,
      "2027-02-08T14:00:00Z",
      timed("2027-02-08T16:00:00Z", "2027-02-08T17:00:00Z"),
    );
    const writes = plan(rent, [february], "2027-01-08T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-01-10T14:00:00Z", "2027-01-10T15:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: rent.id,
        fields: { timing: timed("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z") },
      },
      { op: "delete", id: february.id },
    ]);
  });

  it("2nd Tuesday moved to a Thursday becomes 2nd Thursday", () => {
    const february = exception(
      club,
      "2027-02-09T14:00:00Z",
      timed("2027-02-09T14:00:00Z", "2027-02-09T15:00:00Z"),
      { title: "Club social" },
    );
    const writes = plan(club, [february], "2027-01-12T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-01-14T14:00:00Z", "2027-01-14T15:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: club.id,
        fields: {
          timing: timed("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z"),
          rule: { ...club.rule, on: { kind: "weekday", nth: 2, day: "TH" } },
        },
      },
      { op: "delete", id: february.id },
    ]);
  });

  it("a move to the 29th or later, or within the last 7 days of a last-weekday rule, is last", () => {
    const toFriday29 = plan(club, [], "2027-01-12T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-01-29T14:00:00Z", "2027-01-29T15:00:00Z") },
    });
    expect(toFriday29).toEqual([
      {
        op: "update",
        id: club.id,
        fields: {
          timing: timed("2026-12-25T14:00:00Z", "2026-12-25T15:00:00Z"),
          rule: { ...club.rule, on: { kind: "weekday", nth: -1, day: "FR" } },
        },
      },
    ]);

    const lastTuesday = series("Club", timed("2026-12-29T14:00:00Z", "2026-12-29T15:00:00Z"), {
      freq: "monthly",
      interval: 1,
      on: { kind: "weekday", nth: -1, day: "TU" },
      end: never,
    });
    const toWednesday27 = plan(lastTuesday, [], "2027-01-26T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-01-27T14:00:00Z", "2027-01-27T15:00:00Z") },
    });
    expect(toWednesday27).toEqual([
      {
        op: "update",
        id: lastTuesday.id,
        fields: {
          timing: timed("2026-12-30T14:00:00Z", "2026-12-30T15:00:00Z"),
          rule: { ...lastTuesday.rule, on: { kind: "weekday", nth: -1, day: "WE" } },
        },
      },
    ]);
  });

  it("a moved exception is chosen: every occurrence takes its new time", () => {
    const standup = series(
      "Standup",
      timed("2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z"), // 9:00
      daily,
    );
    const at10 = exception(
      standup,
      "2026-12-09T14:00:00Z",
      timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"),
    );
    const writes = plan(standup, [at10], "2026-12-09T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-09T16:00:00Z", "2026-12-09T17:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: standup.id,
        fields: { timing: timed("2026-12-01T16:00:00Z", "2026-12-01T17:00:00Z") },
      },
      {
        op: "update",
        id: at10.id,
        fields: {
          originalStart: instant("2026-12-09T16:00:00Z"),
          timing: timed("2026-12-09T16:00:00Z", "2026-12-09T17:00:00Z"),
        },
      },
    ]);
  });

  it("exceptions are re-keyed; a moved one keeps its own time, an unmoved retitled one takes the new time", () => {
    const late = exception(
      sleep,
      "2026-12-11T03:45:00Z",
      timed("2026-12-11T04:00:00Z", "2026-12-11T12:15:00Z"), // Dec 10, 11pm
    );
    const retitled = exception(
      sleep,
      "2026-12-13T03:45:00Z",
      timed("2026-12-13T03:45:00Z", "2026-12-13T12:15:00Z"),
      { title: "Late night" },
    );
    const summer = exception(
      sleep,
      "2027-06-09T02:45:00Z", // June 8, 10:45pm EDT
      timed("2027-06-09T02:45:00Z", "2027-06-09T11:15:00Z"),
      { notes: "Camp" },
    );
    const writes = plan(sleep, [late, retitled, summer], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    expect(writes).toEqual([
      { op: "update", id: sleep.id, fields: { timing: sleepMoved } },
      { op: "update", id: late.id, fields: { originalStart: instant("2026-12-11T04:30:00Z") } },
      {
        op: "update",
        id: retitled.id,
        fields: {
          originalStart: instant("2026-12-13T04:30:00Z"),
          timing: timed("2026-12-13T04:30:00Z", "2026-12-13T12:15:00Z"),
        },
      },
      {
        op: "update",
        id: summer.id,
        fields: {
          originalStart: instant("2027-06-09T03:30:00Z"),
          timing: timed("2027-06-09T03:30:00Z", "2027-06-09T11:15:00Z"),
        },
      },
    ]);
  });

  it("an all-day series moves its weekday and re-keys that day's exceptions", () => {
    const recycling = exception(trash, "2026-12-22", allDay("2026-12-22", "2026-12-23"), {
      title: "Recycling",
    });
    const writes = plan(trash, [recycling], "2026-12-15", {
      kind: "update",
      fields: { timing: allDay("2026-12-17", "2026-12-18") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: trash.id,
        fields: { timing: allDay("2026-12-10", "2026-12-11"), rule: weekly(["TH"]) },
      },
      {
        op: "update",
        id: recycling.id,
        fields: { originalStart: date("2026-12-24"), timing: allDay("2026-12-24", "2026-12-25") },
      },
    ]);
  });

  it("other fields go to the series and every exception; cancelled ones stay cancelled", () => {
    const fields = { title: "Databases", location: "Room 2" };
    const writes = plan(klass, [classMonday, classCancelled], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields,
    });
    expect(writes).toEqual([
      { op: "update", id: klass.id, fields },
      { op: "update", id: classMonday.id, fields },
      { op: "update", id: classCancelled.id, fields },
    ]);
  });

  it("switching to all day drops every exception and turns UNTIL into a date", () => {
    const s = series("Class", klass.timing, {
      ...weekly(["MO", "WE", "FR"]),
      end: { kind: "until", until: instant("2027-05-28T14:00:00Z") },
    });
    const monday = { ...classMonday, recurringEventId: s.id };
    const cancelled = { ...classCancelled, recurringEventId: s.id };
    const writes = plan(s, [monday, cancelled], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: allDay("2026-12-09", "2026-12-10") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: s.id,
        fields: {
          timing: allDay("2026-12-07", "2026-12-08"),
          rule: {
            ...weekly(["MO", "WE", "FR"]),
            end: { kind: "until", until: date("2027-05-28") },
          },
        },
      },
      { op: "delete", id: monday.id },
      { op: "delete", id: cancelled.id },
    ]);
  });

  it("a new rule drops every exception and moves the start onto it", () => {
    const writes = plan(klass, [classMonday, classCancelled], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { rule: weekly(["TU", "TH"]) },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: klass.id,
        fields: {
          rule: weekly(["TU", "TH"]),
          timing: timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"),
        },
      },
      { op: "delete", id: classMonday.id },
      { op: "delete", id: classCancelled.id },
    ]);
  });

  it("a weekly day move into the next week re-keys exceptions by the days dragged", () => {
    const friday = exception(
      klass,
      "2026-12-18T15:00:00Z",
      timed("2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
      { title: "Lab" },
    );
    const writes = plan(klass, [friday], "2026-12-11T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-15T15:00:00Z", "2026-12-15T16:00:00Z") }, // next Tue
    });
    // Fri Dec 11 went 4 days on to Tue Dec 15, so Fri Dec 18 goes to Tue Dec 22.
    expect(writes).toEqual([
      { op: "update", id: klass.id, fields: { rule: weekly(["MO", "TU", "WE"]) } },
      {
        op: "update",
        id: friday.id,
        fields: {
          originalStart: instant("2026-12-22T15:00:00Z"),
          timing: timed("2026-12-22T15:00:00Z", "2026-12-22T16:00:00Z"),
        },
      },
    ]);
  });

  it("a weekly day move across the rule's week start re-keys by the days dragged", () => {
    // In a Sunday-first week, Mon Dec 14 dragged back to Sun Dec 13; the rule's weeks start Monday.
    const monday = exception(
      klass,
      "2026-12-21T15:00:00Z",
      timed("2026-12-21T15:00:00Z", "2026-12-21T16:00:00Z"),
      { title: "Lab" },
    );
    const writes = plan(klass, [monday], "2026-12-14T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-13T15:00:00Z", "2026-12-13T16:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: klass.id,
        fields: {
          timing: timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"),
          rule: weekly(["WE", "FR", "SU"]),
        },
      },
      {
        op: "update",
        id: monday.id,
        fields: {
          originalStart: instant("2026-12-20T15:00:00Z"),
          timing: timed("2026-12-20T15:00:00Z", "2026-12-20T16:00:00Z"),
        },
      },
    ]);
  });

  it("a monthly or yearly move that keeps the anchor keeps the start and the exceptions", () => {
    const at10 = (day: string) => timed(`${day}T15:00:00Z`, `${day}T16:00:00Z`);
    // Jan 12 and Feb 9 2027 are both 2nd Tuesdays.
    const clubMarch = exception(
      club,
      "2027-03-09T14:00:00Z",
      timed("2027-03-09T14:00:00Z", "2027-03-09T15:00:00Z"),
      { title: "Social" },
    );
    expect(
      plan(club, [clubMarch], "2027-01-12T14:00:00Z", {
        kind: "update",
        fields: { timing: at10("2027-02-09") },
      }),
    ).toEqual([
      { op: "update", id: club.id, fields: { timing: at10("2026-12-08") } },
      {
        op: "update",
        id: clubMarch.id,
        fields: { originalStart: instant("2027-03-09T15:00:00Z"), timing: at10("2027-03-09") },
      },
    ]);

    const rentMarch = exception(
      rent,
      "2027-03-08T14:00:00Z",
      timed("2027-03-08T14:00:00Z", "2027-03-08T15:00:00Z"),
      { notes: "Late" },
    );
    expect(
      plan(rent, [rentMarch], "2027-01-08T14:00:00Z", {
        kind: "update",
        fields: { timing: at10("2027-02-08") },
      }),
    ).toEqual([
      { op: "update", id: rent.id, fields: { timing: at10("2026-12-08") } },
      {
        op: "update",
        id: rentMarch.id,
        fields: { originalStart: instant("2027-03-08T15:00:00Z"), timing: at10("2027-03-08") },
      },
    ]);

    const birthday = series("Birthday", monthlyTiming, { freq: "yearly", interval: 1, end: never });
    const in2028 = exception(
      birthday,
      "2028-12-08T14:00:00Z",
      timed("2028-12-08T14:00:00Z", "2028-12-08T15:00:00Z"),
      { title: "Party" },
    );
    expect(
      plan(birthday, [in2028], "2027-12-08T14:00:00Z", {
        kind: "update",
        fields: { timing: at10("2028-12-08") },
      }),
    ).toEqual([
      { op: "update", id: birthday.id, fields: { timing: at10("2026-12-08") } },
      {
        op: "update",
        id: in2028.id,
        fields: { originalStart: instant("2028-12-08T15:00:00Z"), timing: at10("2028-12-08") },
      },
    ]);
  });

  it("a yearly move to another day moves the start and drops the exceptions", () => {
    const birthday = series("Birthday", monthlyTiming, { freq: "yearly", interval: 1, end: never });
    const in2028 = exception(birthday, "2028-12-08T14:00:00Z", monthlyTiming, { title: "Party" });
    const writes = plan(birthday, [in2028], "2027-12-08T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-12-10T14:00:00Z", "2027-12-10T15:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: birthday.id,
        fields: { timing: timed("2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z") },
      },
      { op: "delete", id: in2028.id },
    ]);
  });

  it("a timing equal to the chosen occurrence's writes no rule", () => {
    const s = series("Sleep", sleep.timing, { ...daily, end: until("2026-12-20T03:45:00Z") });
    const chosen = occurrenceAt(s, "2026-12-09T03:45:00Z");
    expect(
      plan(s, [], chosen.originalStart, { kind: "update", fields: { timing: chosen.timing } }),
    ).toEqual([]);
  });

  it("a daily day move shifts UNTIL by the same days, timed or all day", () => {
    const s = series("Sleep", sleep.timing, { ...daily, end: until("2026-12-21T03:45:00Z") });
    expect(
      plan(s, [], "2026-12-09T03:45:00Z", {
        kind: "update",
        fields: { timing: timed("2026-12-10T03:45:00Z", "2026-12-10T12:15:00Z") },
      }),
    ).toEqual([
      {
        op: "update",
        id: s.id,
        fields: {
          timing: timed("2026-12-03T03:45:00Z", "2026-12-03T12:15:00Z"),
          rule: { ...daily, end: until("2026-12-22T04:59:59Z") }, // end of Dec 21, EST
        },
      },
    ]);

    const chores = series("Chores", allDay("2026-12-01", "2026-12-02"), {
      ...daily,
      end: { kind: "until", until: date("2026-12-20") },
    });
    expect(
      plan(chores, [], "2026-12-08", {
        kind: "update",
        fields: { timing: allDay("2026-12-10", "2026-12-11") },
      }),
    ).toEqual([
      {
        op: "update",
        id: chores.id,
        fields: {
          timing: allDay("2026-12-03", "2026-12-04"),
          rule: { ...daily, end: { kind: "until", until: date("2026-12-22") } },
        },
      },
    ]);
  });

  it("a time-only change of a moved exception keeps the rule's days and its shown day", () => {
    // Wednesday Dec 9 moved to Thursday Dec 10; its time changes from 10am to 11am.
    const wednesday = exception(
      klass,
      "2026-12-09T15:00:00Z",
      timed("2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z"),
    );
    const writes = plan(klass, [wednesday], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-10T16:00:00Z", "2026-12-10T17:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: klass.id,
        fields: { timing: timed("2026-12-07T16:00:00Z", "2026-12-07T17:00:00Z") },
      },
      {
        op: "update",
        id: wednesday.id,
        fields: {
          originalStart: instant("2026-12-09T16:00:00Z"),
          timing: timed("2026-12-10T16:00:00Z", "2026-12-10T17:00:00Z"), // still Thursday, at 11
        },
      },
    ]);
  });

  it("a moved exception dragged back onto the rule's day keeps the anchor and the exceptions", () => {
    // Rent on day 8: Jan 8 was moved to Jan 9, then dragged back to Jan 8.
    const january = exception(
      rent,
      "2027-01-08T14:00:00Z",
      timed("2027-01-09T14:00:00Z", "2027-01-09T15:00:00Z"),
    );
    const march = exception(
      rent,
      "2027-03-08T14:00:00Z",
      timed("2027-03-08T14:00:00Z", "2027-03-08T15:00:00Z"),
      { notes: "Late" },
    );
    const writes = plan(rent, [january, march], "2027-01-08T14:00:00Z", {
      kind: "update",
      fields: { timing: timed("2027-01-08T14:00:00Z", "2027-01-08T15:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: january.id,
        fields: { timing: timed("2027-01-08T14:00:00Z", "2027-01-08T15:00:00Z") },
      },
    ]);
  });

  it("a moved exception dragged to another day swaps its own rule weekday", () => {
    // Wednesday Dec 9, shown on Thursday, dragged to Friday: Mon/Wed/Fri becomes Mon/Fri.
    const wednesday = exception(
      klass,
      "2026-12-09T15:00:00Z",
      timed("2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z"),
    );
    const writes = plan(klass, [wednesday], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z") },
    });
    expect(writes).toEqual([
      { op: "update", id: klass.id, fields: { rule: weekly(["MO", "FR"]) } },
      { op: "delete", id: wednesday.id },
    ]);
  });

  it("a daily day move re-keys exceptions on adjacent days onto each other's dates", () => {
    const dec9 = exception(
      sleep,
      "2026-12-10T03:45:00Z",
      timed("2026-12-10T03:45:00Z", "2026-12-10T12:15:00Z"),
      { title: "Party" },
    );
    const dec10 = exception(
      sleep,
      "2026-12-11T03:45:00Z",
      timed("2026-12-11T04:00:00Z", "2026-12-11T12:15:00Z"), // moved to 11pm
    );
    const writes = plan(sleep, [dec9, dec10], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-10T03:45:00Z", "2026-12-10T12:15:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: sleep.id,
        fields: { timing: timed("2026-12-03T03:45:00Z", "2026-12-03T12:15:00Z") },
      },
      {
        op: "update",
        id: dec9.id,
        fields: {
          originalStart: instant("2026-12-11T03:45:00Z"),
          timing: timed("2026-12-11T03:45:00Z", "2026-12-11T12:15:00Z"),
        },
      },
      { op: "update", id: dec10.id, fields: { originalStart: instant("2026-12-12T03:45:00Z") } },
    ]);
  });

  it("switching all day to timed drops the exceptions and makes UNTIL the end of its date", () => {
    const t = series("Trash", trash.timing, {
      ...weekly(["TU"]),
      end: { kind: "until", until: date("2027-03-30") },
    });
    const recycling = exception(t, "2026-12-22", allDay("2026-12-22", "2026-12-23"));
    const writes = plan(t, [recycling], "2026-12-15", {
      kind: "update",
      fields: { timing: timed("2026-12-15T14:00:00Z", "2026-12-15T15:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: t.id,
        fields: {
          timing: timed("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z"),
          rule: { ...weekly(["TU"]), end: until("2027-03-31T03:59:59Z") }, // EDT
        },
      },
      { op: "delete", id: recycling.id },
    ]);
  });

  it("delete all deletes every exception, then the series", () => {
    expect(
      plan(klass, [classMonday, classCancelled], "2026-12-09T15:00:00Z", { kind: "delete" }),
    ).toEqual([
      { op: "delete", id: classMonday.id },
      { op: "delete", id: classCancelled.id },
      { op: "delete", id: klass.id },
    ]);
  });
});

describe("planSeriesEdit, This and following", () => {
  const at9 = series("Standup", timed("2026-12-01T14:00:00Z", "2026-12-01T15:00:00Z"), daily);

  it("ends the old series the day before and starts a new one at the chosen date", () => {
    const writes = follow(sleep, [], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    expect(writes).toEqual([
      { op: "insert", row: inserted(sleep, { timing: sleepLater, rule: daily }) },
      {
        op: "update",
        id: sleep.id,
        fields: { rule: { ...daily, end: until("2026-12-08T04:59:59Z") } }, // Dec 7 11:59:59pm
      },
    ]);
  });

  it("a move to an earlier day cuts before the new first date", () => {
    const dec9 = timed("2026-12-09T14:00:00Z", "2026-12-09T15:00:00Z");
    const writes = follow(at9, [], "2026-12-10T14:00:00Z", {
      kind: "update",
      fields: { timing: dec9 },
    });
    expect(writes).toEqual([
      { op: "insert", row: inserted(at9, { timing: dec9, rule: daily }) },
      {
        op: "update",
        id: at9.id,
        fields: { rule: { ...daily, end: until("2026-12-09T04:59:59Z") } }, // end of Dec 8
      },
    ]);
  });

  it("COUNT splits into UNTIL and the remaining count", () => {
    const s = series("Standup", timed("2026-12-07T14:00:00Z", "2026-12-07T15:00:00Z"), {
      ...daily,
      end: { kind: "count", count: 10 },
    });
    const at10 = timed("2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z");
    const writes = follow(s, [], "2026-12-10T14:00:00Z", {
      kind: "update",
      fields: { timing: at10 },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(s, { timing: at10, rule: { ...daily, end: { kind: "count", count: 7 } } }),
      },
      {
        op: "update",
        id: s.id,
        fields: { rule: { ...daily, end: until("2026-12-10T04:59:59Z") } }, // end of Dec 9
      },
    ]);
  });

  it("changed exceptions after the cut are deleted; cancelled ones move to the new series", () => {
    const early = exception(
      sleep,
      "2026-12-06T03:45:00Z",
      timed("2026-12-06T03:45:00Z", "2026-12-06T12:15:00Z"),
      { title: "Early" },
    );
    const late = exception(
      sleep,
      "2026-12-11T03:45:00Z",
      timed("2026-12-11T04:00:00Z", "2026-12-11T12:15:00Z"),
    );
    const cancelled = exception(
      sleep,
      "2026-12-13T03:45:00Z", // Dec 12
      timed("2026-12-13T03:45:00Z", "2026-12-13T12:15:00Z"),
      { cancelled: true },
    );
    const writes = follow(sleep, [early, late, cancelled], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    expect(writes).toEqual([
      { op: "insert", row: inserted(sleep, { timing: sleepLater, rule: daily }) },
      {
        op: "update",
        id: sleep.id,
        fields: { rule: { ...daily, end: until("2026-12-08T04:59:59Z") } },
      },
      {
        op: "update",
        id: cancelled.id,
        fields: { recurringEventId: NEW_ID, originalStart: instant("2026-12-13T04:30:00Z") },
      },
      { op: "delete", id: late.id },
    ]);
  });

  it("the chosen exception's fields and the patch make the new series; its row is deleted", () => {
    const wednesday = exception(
      klass,
      "2026-12-09T15:00:00Z",
      timed("2026-12-09T15:30:00Z", "2026-12-09T16:30:00Z"),
      { location: "Lab 1" },
    );
    const writes = follow(klass, [wednesday, classMonday], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { title: "Databases" },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, {
          title: "Databases",
          location: "Lab 1",
          timing: timed("2026-12-09T15:30:00Z", "2026-12-09T16:30:00Z"),
        }),
      },
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-09T04:59:59Z") } },
      },
      { op: "delete", id: wednesday.id },
      { op: "delete", id: classMonday.id },
    ]);
  });

  it("keeps the wall time across the November change", () => {
    const run = series("Run", timed("2026-10-01T13:00:00Z", "2026-10-01T14:00:00Z"), daily); // 9am EDT
    const at10 = timed("2026-10-30T14:00:00Z", "2026-10-30T15:00:00Z");
    const writes = follow(run, [], "2026-10-30T13:00:00Z", {
      kind: "update",
      fields: { timing: at10 },
    });
    expect(writes).toEqual([
      { op: "insert", row: inserted(run, { timing: at10, rule: daily }) },
      {
        op: "update",
        id: run.id,
        fields: { rule: { ...daily, end: until("2026-10-30T03:59:59Z") } },
      },
    ]);
    const nov5 = { start: instant("2026-11-05T05:00:00Z"), end: instant("2026-11-06T05:00:00Z") };
    expect(occurrences({ timing: at10, rule: daily }, nov5, ny)[0]?.timing).toEqual(
      timed("2026-11-05T15:00:00Z", "2026-11-05T16:00:00Z"), // 10am EST
    );
  });

  it("a moved exception dragged to a day in the rule merges its own weekday", () => {
    const wednesday = exception(
      klass,
      "2026-12-09T15:00:00Z",
      timed("2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z"), // shown Thursday
      { location: "Lab 1" },
    );
    const writes = follow(klass, [wednesday], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, {
          location: "Lab 1",
          timing: timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z"),
          rule: weekly(["MO", "FR"]),
        }),
      },
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-09T04:59:59Z") } },
      },
      { op: "delete", id: wednesday.id },
    ]);
  });

  it("a time-only change of a moved exception keeps it on its shown day, in the new series", () => {
    // Wednesday Dec 16 moved to Thursday Dec 17, dragged there from 10am to 11am.
    const wednesday = exception(
      klass,
      "2026-12-16T15:00:00Z",
      timed("2026-12-17T15:00:00Z", "2026-12-17T16:00:00Z"),
    );
    const at11 = timed("2026-12-17T16:00:00Z", "2026-12-17T17:00:00Z");
    const writes = follow(klass, [wednesday], "2026-12-16T15:00:00Z", {
      kind: "update",
      fields: { timing: at11 },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, { timing: timed("2026-12-16T16:00:00Z", "2026-12-16T17:00:00Z") }),
      },
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-16T04:59:59Z") } },
      },
      {
        op: "update",
        id: wednesday.id,
        fields: {
          recurringEventId: NEW_ID,
          originalStart: instant("2026-12-16T16:00:00Z"),
          timing: at11,
        },
      },
    ]);
  });

  it("a daily moved exception switched to all day, This and following, starts the new series where it was shown", () => {
    // Daily 10-11am from Dec 9; Dec 16 was moved to Dec 17 and is now made all day there.
    const everyDay = series(
      "Standup",
      timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"),
      daily,
    );
    const moved = exception(
      everyDay,
      "2026-12-16T15:00:00Z",
      timed("2026-12-17T15:00:00Z", "2026-12-17T16:00:00Z"),
    );
    const writes = follow(everyDay, [moved], "2026-12-16T15:00:00Z", {
      kind: "update",
      fields: { timing: allDay("2026-12-17", "2026-12-18") },
    });
    const insert = writes.find((w) => w.op === "insert");
    expect(insert?.op === "insert" && insert.row.timing).toEqual(
      allDay("2026-12-17", "2026-12-18"),
    );
  });

  it("a merge into the next week starts the new series at its next date, losing none", () => {
    // Mon/Wed/Fri, Wed Dec 9 dragged to Mon Dec 14: Mon/Fri from Fri Dec 11.
    const writes = follow(klass, [], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-14T15:00:00Z", "2026-12-14T16:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, {
          timing: timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z"),
          rule: weekly(["MO", "FR"]),
        }),
      },
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-09T04:59:59Z") } },
      },
    ]);
  });

  it("a weekly drag into the next week starts the new series at the next date, losing none", () => {
    // Mon/Wed/Fri, Wed Dec 9 dragged to Tue Dec 15: Mon/Tue/Fri from Fri Dec 11; the cancelled
    // Wed Dec 16 moves 6 days on with it, to Tue Dec 22.
    const writes = follow(klass, [classCancelled], "2026-12-09T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-15T15:00:00Z", "2026-12-15T16:00:00Z") },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, {
          timing: timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z"),
          rule: weekly(["MO", "TU", "FR"]),
        }),
      },
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-09T04:59:59Z") } },
      },
      {
        op: "update",
        id: classCancelled.id,
        fields: { recurringEventId: NEW_ID, originalStart: instant("2026-12-22T15:00:00Z") },
      },
    ]);
  });

  it("on the last occurrence it ends the old series and starts a one-date series", () => {
    const s = series("Standup", timed("2026-12-07T14:00:00Z", "2026-12-07T15:00:00Z"), {
      ...daily,
      end: { kind: "count", count: 5 }, // Dec 7-11
    });
    const at10 = timed("2026-12-11T15:00:00Z", "2026-12-11T16:00:00Z");
    const endDec10 = { rule: { ...daily, end: until("2026-12-11T04:59:59Z") } };
    expect(
      follow(s, [], "2026-12-11T14:00:00Z", { kind: "update", fields: { timing: at10 } }),
    ).toEqual([
      {
        op: "insert",
        row: inserted(s, { timing: at10, rule: { ...daily, end: { kind: "count", count: 1 } } }),
      },
      { op: "update", id: s.id, fields: endDec10 },
    ]);
    expect(follow(s, [], "2026-12-11T14:00:00Z", { kind: "delete" })).toEqual([
      { op: "update", id: s.id, fields: endDec10 },
    ]);
  });

  it("keeps the wall time through the fall-back repeated hour", () => {
    // 1:30am daily; on Sun Nov 1 2026 1:00-2:00am happens twice (EDT, then EST).
    const night = series("Backup", timed("2026-10-25T05:30:00Z", "2026-10-25T06:00:00Z"), daily);
    const at145 = timed("2026-11-01T05:45:00Z", "2026-11-01T06:15:00Z"); // the first 1:45, EDT
    const expected = [
      { op: "insert", row: inserted(night, { timing: at145, rule: daily }) },
      {
        op: "update",
        id: night.id,
        fields: { rule: { ...daily, end: until("2026-11-01T03:59:59Z") } }, // end of Oct 31, EDT
      },
    ];
    const change = (timing: EventTiming) => ({ kind: "update", fields: { timing } }) as const;
    expect(follow(night, [], "2026-11-01T05:30:00Z", change(at145))).toEqual(expected);
    // Dropped on the second 1:45 (EST), it is the same wall time: the first is kept.
    const second = timed("2026-11-01T06:45:00Z", "2026-11-01T07:15:00Z");
    expect(follow(night, [], "2026-11-01T05:30:00Z", change(second))).toEqual(expected);
    const nov2 = { start: instant("2026-11-02T05:00:00Z"), end: instant("2026-11-03T05:00:00Z") };
    expect(occurrences({ timing: at145, rule: daily }, nov2, ny)[0]?.timing).toEqual(
      timed("2026-11-02T06:45:00Z", "2026-11-02T07:15:00Z"), // 1:45am EST
    );
  });

  it("keeps the wall time when it splits on the March change", () => {
    // 9am daily; Sun Mar 14 2027 springs forward at 2am, so 9am is 13:00Z from that day.
    const s = series("Run", timed("2027-03-01T14:00:00Z", "2027-03-01T15:00:00Z"), daily);
    const at10 = timed("2027-03-14T14:00:00Z", "2027-03-14T15:00:00Z"); // 10am EDT
    const writes = follow(s, [], "2027-03-14T13:00:00Z", {
      kind: "update",
      fields: { timing: at10 },
    });
    expect(writes).toEqual([
      { op: "insert", row: inserted(s, { timing: at10, rule: daily }) },
      {
        op: "update",
        id: s.id,
        fields: { rule: { ...daily, end: until("2027-03-14T04:59:59Z") } }, // end of Mar 13, EST
      },
    ]);
  });

  it("an all-day series splits on dates, with a date UNTIL", () => {
    const writes = follow(trash, [], "2026-12-15", {
      kind: "update",
      fields: { timing: allDay("2026-12-17", "2026-12-18") },
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(trash, { timing: allDay("2026-12-17", "2026-12-18"), rule: weekly(["TH"]) }),
      },
      {
        op: "update",
        id: trash.id,
        fields: { rule: { ...weekly(["TU"]), end: { kind: "until", until: date("2026-12-14") } } },
      },
    ]);
  });

  it("delete following sets UNTIL and deletes the exceptions from the cut", () => {
    const monday7 = exception(
      klass,
      "2026-12-07T15:00:00Z",
      timed("2026-12-07T15:30:00Z", "2026-12-07T16:30:00Z"),
    );
    const writes = follow(klass, [monday7, classMonday, classCancelled], "2026-12-09T15:00:00Z", {
      kind: "delete",
    });
    expect(writes).toEqual([
      {
        op: "update",
        id: klass.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-09T04:59:59Z") } },
      },
      { op: "delete", id: classMonday.id },
      { op: "delete", id: classCancelled.id },
    ]);
  });

  it("a move before the series start leaves no old occurrence: it plans as All events", () => {
    // Daily from Wed Dec 9; Thu Dec 10 dragged to Mon Dec 7.
    const s = series("Standup", timed("2026-12-09T14:00:00Z", "2026-12-09T15:00:00Z"), daily);
    const change = {
      kind: "update",
      fields: { timing: timed("2026-12-07T14:00:00Z", "2026-12-07T15:00:00Z") },
    } as const;
    const writes = follow(s, [], "2026-12-10T14:00:00Z", change);
    expect(writes).toEqual([
      {
        op: "update",
        id: s.id,
        fields: { timing: timed("2026-12-06T14:00:00Z", "2026-12-06T15:00:00Z") },
      },
    ]);
    expect(writes).toEqual(plan(s, [], "2026-12-10T14:00:00Z", change));
  });

  it("on the first occurrence it plans as All events", () => {
    const change = {
      kind: "update",
      fields: { timing: timed("2026-12-07T16:00:00Z", "2026-12-07T17:00:00Z") },
    } as const;
    const writes = follow(klass, [classMonday], "2026-12-07T15:00:00Z", change);
    expect(writes).toEqual(plan(klass, [classMonday], "2026-12-07T15:00:00Z", change));
    expect(writes[0]).toMatchObject({ op: "update", id: klass.id });
    expect(follow(klass, [classMonday], "2026-12-07T15:00:00Z", { kind: "delete" })).toEqual([
      { op: "delete", id: classMonday.id },
      { op: "delete", id: klass.id },
    ]);
  });
});

describe("planStopSeries", () => {
  const classTuesday = exception(
    klass,
    "2026-12-09T15:00:00Z",
    timed("2026-12-09T15:30:00Z", "2026-12-09T16:30:00Z"),
  );
  const fridayCancelled = exception(
    klass,
    "2026-12-18T15:00:00Z",
    timed("2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
    { cancelled: true },
  );
  // Wed Dec 16 moved to Thu Dec 17, 3pm, with its own title and notes.
  const lab = exception(
    klass,
    "2026-12-16T15:00:00Z",
    timed("2026-12-17T20:00:00Z", "2026-12-17T21:00:00Z"),
    { title: "Lab", notes: "Bring goggles" },
  );
  const endOfDec15 = until("2026-12-16T04:59:59Z"); // EST

  it("stopping a middle occurrence ends the series the day before and keeps the chosen as a one-off", () => {
    const writes = stop(klass, [classTuesday, fridayCancelled], "2026-12-16T15:00:00Z", {
      title: "Databases",
    });
    expect(writes).toEqual([
      {
        op: "insert",
        row: inserted(klass, {
          title: "Databases",
          timing: timed("2026-12-16T15:00:00Z", "2026-12-16T16:00:00Z"),
          rule: null,
        }),
      },
      { op: "delete", id: fridayCancelled.id },
      { op: "update", id: klass.id, fields: { rule: { ...klass.rule!, end: endOfDec15 } } },
    ]);
  });

  it("deletes the chosen date's own exception too", () => {
    const writes = stop(klass, [classTuesday, lab, fridayCancelled], "2026-12-16T15:00:00Z", {
      title: "Databases",
    });
    expect(writes.filter((w) => w.op === "delete")).toEqual([
      { op: "delete", id: lab.id },
      { op: "delete", id: fridayCancelled.id },
    ]);
  });

  it("a chosen exception's own values are the one-off's base", () => {
    expect(stop(klass, [lab], "2026-12-16T15:00:00Z")).toEqual([
      { op: "insert", row: inserted(lab, {}) },
      { op: "delete", id: lab.id },
      { op: "update", id: klass.id, fields: { rule: { ...klass.rule!, end: endOfDec15 } } },
    ]);
  });

  it("stopping the first occurrence turns the series row into the one-off", () => {
    const writes = stop(klass, [classMonday, classCancelled], "2026-12-07T15:00:00Z", {
      title: "Databases",
    });
    expect(writes).toEqual([
      { op: "delete", id: classMonday.id },
      { op: "delete", id: classCancelled.id },
      { op: "update", id: klass.id, fields: { title: "Databases", rule: null } },
    ]);
  });

  it("a COUNT rule becomes UNTIL", () => {
    const ten = series("Class", klass.timing, {
      ...weekly(["MO", "WE", "FR"]),
      end: { kind: "count", count: 10 },
    });
    // The 4th occurrence: Dec 7, 9, 11, then Mon Dec 14.
    expect(stop(ten, [], "2026-12-14T15:00:00Z")).toEqual([
      {
        op: "insert",
        row: inserted(ten, {
          timing: timed("2026-12-14T15:00:00Z", "2026-12-14T16:00:00Z"),
          rule: null,
        }),
      },
      {
        op: "update",
        id: ten.id,
        fields: { rule: { ...weekly(["MO", "WE", "FR"]), end: until("2026-12-14T04:59:59Z") } },
      },
    ]);
  });

  it("all day", () => {
    expect(stop(trash, [], "2026-12-22")).toEqual([
      {
        op: "insert",
        row: inserted(trash, { timing: allDay("2026-12-22", "2026-12-23"), rule: null }),
      },
      {
        op: "update",
        id: trash.id,
        fields: { rule: { ...weekly(["TU"]), end: { kind: "until", until: date("2026-12-21") } } },
      },
    ]);
  });
});

describe("invertWrites", () => {
  interface Table {
    rows: Map<EventId, StoredEvent>;
    imports: Map<string, EventId | null>;
  }
  const NOW = instant("2026-12-08T12:00:00Z");

  /** Applies writes as `apply_series_edit` would, checking ids and the series foreign key. */
  function apply(table: Table, writes: readonly SeriesWrite[]): Table {
    const rows = new Map(table.rows);
    const imports = new Map(table.imports);
    for (const w of writes) {
      if (w.op === "insert") {
        if (rows.has(w.row.id)) throw new Error(`duplicate ${w.row.id}`);
        const createdAt = w.row.createdAt ?? NOW;
        rows.set(w.row.id, { ...w.row, createdAt, updatedAt: createdAt });
        for (const id of w.importIds ?? []) imports.set(id, w.row.id);
      } else {
        const current = rows.get(w.id);
        if (!current) throw new Error(`no row ${w.id}`);
        if (w.op === "update") rows.set(w.id, { ...current, ...w.fields });
        else {
          rows.delete(w.id);
          for (const [id, eventId] of imports) if (eventId === w.id) imports.set(id, null);
        }
      }
      for (const r of rows.values()) {
        if (r.recurringEventId && !rows.has(r.recurringEventId)) {
          throw new Error(`${r.id} points at a missing series`);
        }
      }
    }
    return { rows, imports };
  }
  const tableOf = (rows: StoredEvent[], imports: Record<string, EventId> = {}): Table => ({
    rows: new Map(rows.map((r) => [r.id, r])),
    imports: new Map(Object.entries(imports)),
  });
  function linksOf(table: Table): Map<EventId, string[]> {
    const links = new Map<EventId, string[]>();
    for (const [id, eventId] of table.imports) {
      if (eventId) links.set(eventId, [...(links.get(eventId) ?? []), id]);
    }
    return links;
  }
  function roundTrip(start: Table, writes: SeriesWrite[]) {
    const after = apply(start, writes);
    expect(after).not.toEqual(start);
    return apply(after, invertWrites(writes, start.rows, linksOf(start)));
  }

  it("invertWrites restores every row", () => {
    const friday = exception(
      klass,
      "2026-12-18T15:00:00Z",
      timed("2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
      { title: "Lab" },
    );
    const allMove = plan(klass, [classMonday, friday], "2026-12-11T15:00:00Z", {
      kind: "update",
      fields: { timing: timed("2026-12-12T15:00:00Z", "2026-12-12T16:00:00Z") },
    });
    const classes = tableOf([klass, classMonday, friday]);
    expect(roundTrip(classes, allMove)).toEqual(classes);

    const late = exception(
      sleep,
      "2026-12-11T03:45:00Z",
      timed("2026-12-11T04:00:00Z", "2026-12-11T12:15:00Z"),
    );
    const cancelled = exception(
      sleep,
      "2026-12-13T03:45:00Z",
      timed("2026-12-13T03:45:00Z", "2026-12-13T12:15:00Z"),
      { cancelled: true },
    );
    const split = follow(sleep, [late, cancelled], "2026-12-09T03:45:00Z", {
      kind: "update",
      fields: { timing: sleepLater },
    });
    const nights = tableOf([sleep, late, cancelled]);
    expect(roundTrip(nights, split)).toEqual(nights);

    // A moved exception kept on its shown day, All events and This and following.
    const thursday = exception(
      klass,
      "2026-12-16T15:00:00Z",
      timed("2026-12-17T15:00:00Z", "2026-12-17T16:00:00Z"),
    );
    const at11 = {
      kind: "update",
      fields: { timing: timed("2026-12-17T16:00:00Z", "2026-12-17T17:00:00Z") },
    } as const;
    const moved = tableOf([klass, thursday]);
    expect(roundTrip(moved, plan(klass, [thursday], "2026-12-16T15:00:00Z", at11))).toEqual(moved);
    expect(roundTrip(moved, follow(klass, [thursday], "2026-12-16T15:00:00Z", at11))).toEqual(
      moved,
    );

    const deleteAll = plan(klass, [classMonday, classCancelled], "2026-12-09T15:00:00Z", {
      kind: "delete",
    });
    const imported = tableOf([klass, classMonday, classCancelled], { "google-1": klass.id });
    expect(roundTrip(imported, deleteAll)).toEqual(imported);

    // Stopping a series, in the middle and on the first occurrence.
    const thursdayLab = exception(
      klass,
      "2026-12-16T15:00:00Z",
      timed("2026-12-17T20:00:00Z", "2026-12-17T21:00:00Z"),
      { title: "Lab" },
    );
    const stopped = tableOf([klass, classMonday, thursdayLab, friday], { "google-1": klass.id });
    const exceptions = [classMonday, thursdayLab, friday];
    const middle = stop(klass, exceptions, "2026-12-16T15:00:00Z", { notes: "Last one" });
    expect(roundTrip(stopped, middle)).toEqual(stopped);
    const first = stop(klass, exceptions, "2026-12-07T15:00:00Z", { title: "Databases" });
    expect(roundTrip(stopped, first)).toEqual(stopped);
  });

  it("swaps each write for its opposite, in reverse order", () => {
    const writes: SeriesWrite[] = [
      { op: "update", id: klass.id, fields: { title: "Databases", rule: weekly(["MO"]) } },
      { op: "delete", id: classMonday.id },
    ];
    const before = new Map([klass, classMonday].map((r) => [r.id, r]));
    const { updatedAt: _u, ...monday } = classMonday;
    expect(invertWrites(writes, before, new Map([[classMonday.id, ["google-2"]]]))).toEqual([
      { op: "insert", row: monday, importIds: ["google-2"] },
      { op: "update", id: klass.id, fields: { title: "Class", rule: klass.rule } },
    ]);
  });
});
