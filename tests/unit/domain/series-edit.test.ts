import { describe, expect, it } from "vitest";
import {
  occurrences,
  planSeriesEdit,
  type EventTiming,
  type RepeatRule,
  type SeriesEdit,
  type Weekday,
} from "@/modules/events/domain";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import { EventIdSchema, LocalDateSchema, canonicalInstant } from "@/modules/shared/domain";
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
    areaSetByUser: false,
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
    expect(toFriday29[0]).toMatchObject({
      fields: { rule: { on: { kind: "weekday", nth: -1, day: "FR" } } },
    });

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
    expect(toWednesday27[0]).toMatchObject({
      fields: { rule: { on: { kind: "weekday", nth: -1, day: "WE" } } },
    });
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

  it("This and following is not planned yet", () => {
    const edit: SeriesEdit = {
      series: klass,
      exceptions: [],
      chosen: occurrenceAt(klass, "2026-12-09T15:00:00Z"),
      change: { kind: "delete" },
      scope: "following",
      newId: newEventId,
    };
    expect(() => planSeriesEdit(edit)).toThrow();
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
