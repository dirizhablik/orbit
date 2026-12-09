process.env.TZ = "Asia/Tokyo"; // nothing here may depend on the machine's zone

import { describe, expect, it } from "vitest";
import {
  draftFrom,
  followStart,
  invalidFields,
  newDraft,
  newEventOf,
  patchOf,
  rangeDraft,
  timingOf,
  withStart,
  type Draft,
} from "@/components/editor/draft";
import {
  EventPatchSchema,
  NewEventInputSchema,
  type CalendarItem,
  type RepeatRule,
} from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const at = (s: string) => s as Instant;

const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: "event:1",
  kind: "event",
  title: "Lecture",
  timing: { kind: "timed", start: at("2026-12-08T14:00:00Z"), end: at("2026-12-08T15:15:00Z") },
  lifeAreaId: null,
  origin: null,
  sourceColor: null,
  location: "Room 1",
  notes: null,
  meetingLink: null,
  busy: true,
  ref: { kind: "event", id: "11111111-1111-4111-8111-111111111111" as never },
  repeat: null,
  rule: null,
  firstOfSeries: false,
  overdue: false,
  ...over,
});

describe("draft", () => {
  it("a new event starts at the half hour, ends 60 minutes later in absolute time (DST fall-back)", () => {
    const draft = newDraft(d("2026-11-01"), 95, NY);
    expect(draft).toMatchObject({
      title: "",
      allDay: false,
      startDate: "2026-11-01",
      startMinute: 90,
    });
    expect(timingOf(draft, NY)).toEqual({
      kind: "timed",
      start: "2026-11-01T05:30:00Z", // the first 1:30 (EDT)
      end: "2026-11-01T06:30:00Z", // the second 1:30 (EST)
    });
  });

  it("a new event in the spring-forward gap moves forward by the gap", () => {
    const draft = newDraft(d("2026-03-08"), 150, NY); // 2:30 doesn't exist
    expect(timingOf(draft, NY)).toEqual({
      kind: "timed",
      start: "2026-03-08T07:30:00Z", // 3:30 EDT
      end: "2026-03-08T08:30:00Z",
    });
  });

  it("a new event is capped at 23:00", () => {
    expect(newDraft(d("2026-12-08"), 1439, NY)).toMatchObject({ startMinute: 1380 });
  });

  it("a dragged range keeps its wall times; an end of 1440 is midnight after the day", () => {
    const draft = rangeDraft(d("2026-12-08"), 840, 915, NY);
    expect(draft).toMatchObject({
      title: "",
      startDate: "2026-12-08",
      startMinute: 840,
      endDate: "2026-12-08",
      endMinute: 915,
    });
    expect(timingOf(draft, NY)).toEqual({
      kind: "timed",
      start: "2026-12-08T19:00:00Z",
      end: "2026-12-08T20:15:00Z",
    });
    const late = rangeDraft(d("2026-12-08"), 1425, 1440, NY);
    expect(late).toMatchObject({ endDate: "2026-12-09", endMinute: 0 });
    expect(timingOf(late, NY)).toEqual({
      kind: "timed",
      start: "2026-12-09T04:45:00Z",
      end: "2026-12-09T05:00:00Z",
    });
  });

  it("a dragged range starting in spring-forward's gap moves forward and still lasts 15 minutes", () => {
    // 2:00 doesn't exist on 2026-03-08: it is 3:00 EDT, the same instant as the 3:00 end.
    const gap = rangeDraft(d("2026-03-08"), 120, 180, NY);
    expect(gap).toMatchObject({
      startMinute: 180,
      endMinute: 195,
      startAt: "2026-03-08T07:00:00Z",
    });
    expect(timingOf(gap, NY)).toEqual({
      kind: "timed",
      start: "2026-03-08T07:00:00Z", // 3:00 EDT
      end: "2026-03-08T07:15:00Z",
    });
    expect(invalidFields(gap, NY).end).toBe(false);
    // 2:30 is 3:30 EDT, after the 3:15 end.
    const after = rangeDraft(d("2026-03-08"), 150, 195, NY);
    expect(timingOf(after, NY)).toEqual({
      kind: "timed",
      start: "2026-03-08T07:30:00Z", // 3:30 EDT
      end: "2026-03-08T07:45:00Z",
    });
    expect(invalidFields(after, NY).end).toBe(false);
  });

  it("a dragged range from fall-back's 1:30 starts at the first 1:30", () => {
    const draft = rangeDraft(d("2026-11-01"), 90, 135, NY);
    expect(draft).toMatchObject({
      startMinute: 90,
      endMinute: 135,
      startAt: "2026-11-01T05:30:00Z",
    });
    expect(timingOf(draft, NY)).toEqual({
      kind: "timed",
      start: "2026-11-01T05:30:00Z", // 1:30 EDT
      end: "2026-11-01T07:15:00Z", // 2:15 EST
    });
  });

  it("reads a timed item as wall times in the zone", () => {
    expect(draftFrom(item(), NY)).toMatchObject({
      startDate: "2026-12-08",
      startMinute: 9 * 60,
      endDate: "2026-12-08",
      endMinute: 10 * 60 + 15,
      location: "Room 1",
      notes: "",
      meetingLink: "",
      areaPicked: false,
    });
  });

  it("withStart keeps the duration", () => {
    const moved = withStart(draftFrom(item(), NY), d("2026-12-09"), 23 * 60, NY);
    expect(timingOf(moved, NY)).toEqual({
      kind: "timed",
      start: "2026-12-10T04:00:00Z",
      end: "2026-12-10T05:15:00Z",
    });
    expect(moved).toMatchObject({ endDate: "2026-12-10", endMinute: 15 });
  });

  it("shows an all-day end inclusive and stores it exclusive", () => {
    const allDay = item({
      timing: { kind: "all_day", startDate: d("2026-12-24"), endDate: d("2026-12-26") },
    });
    const draft = draftFrom(allDay, NY);
    expect(draft).toMatchObject({ allDay: true, startDate: "2026-12-24", endDate: "2026-12-25" });
    expect(timingOf(draft, NY)).toEqual({
      kind: "all_day",
      startDate: "2026-12-24",
      endDate: "2026-12-26",
    });
  });

  it("withStart on an all-day draft keeps the number of days", () => {
    const draft = draftFrom(
      item({ timing: { kind: "all_day", startDate: d("2026-12-24"), endDate: d("2026-12-26") } }),
      NY,
    );
    expect(withStart(draft, d("2026-12-31"), 0, NY)).toMatchObject({
      startDate: "2026-12-31",
      endDate: "2027-01-01",
    });
  });
});

describe("fall-back's repeated hour", () => {
  it("changing only the end keeps the stored start", () => {
    const repeated = item({
      timing: { kind: "timed", start: at("2026-11-01T06:30:00Z"), end: at("2026-11-01T07:00:00Z") },
    });
    const before = draftFrom(repeated, NY);
    const after = { ...before, endMinute: 135 };
    expect(timingOf(after, NY)).toEqual({
      kind: "timed",
      start: "2026-11-01T06:30:00Z",
      end: "2026-11-01T07:15:00Z",
    });
    expect(patchOf(before, after, NY)?.timing).toMatchObject({ start: "2026-11-01T06:30:00Z" });
  });
});

describe("patchOf", () => {
  const before = draftFrom(item(), NY);
  const edit = (next: Partial<Draft>) => patchOf(before, { ...before, ...next }, NY);

  it("nothing changed → null", () => {
    expect(patchOf(before, { ...before }, NY)).toBeNull();
    expect(edit({ title: " Lecture " })).toBeNull();
  });

  it("only the changed fields", () => {
    expect(edit({ location: "Room 2" })).toEqual({ location: "Room 2" });
    expect(edit({ location: "  " })).toEqual({ location: null });
    expect(edit({ busy: false, notes: "bring laptop" })).toEqual({
      busy: false,
      notes: "bring laptop",
    });
    expect(edit({ endMinute: 11 * 60 })).toEqual({
      timing: {
        kind: "timed",
        start: "2026-12-08T14:00:00Z",
        end: "2026-12-08T16:00:00Z",
      },
    });
  });

  it("an empty title keeps the old one", () => {
    expect(edit({ title: "  " })).toBeNull();
    expect(edit({ title: "  ", location: "Lab" })).toEqual({ location: "Lab" });
    expect(edit({ title: " Seminar " })).toEqual({ title: "Seminar" });
  });

  it("a meeting link that isn't http(s) is not sent", () => {
    expect(edit({ meetingLink: "javascript:alert(1)" })).toBeNull();
    expect(edit({ meetingLink: "https://meet.example/abc" })).toEqual({
      meetingLink: "https://meet.example/abc",
    });
  });

  it("an end at or before the start is invalid: the timing isn't sent, the rest is", () => {
    const bad = { ...before, endMinute: 9 * 60, location: "Lab" }; // ends at its 9:00 start
    expect(invalidFields(bad, NY)).toMatchObject({ end: true, meetingLink: false });
    expect(patchOf(before, bad, NY)).toEqual({ location: "Lab" });
    const allDay = draftFrom(
      item({ timing: { kind: "all_day", startDate: d("2026-12-24"), endDate: d("2026-12-25") } }),
      NY,
    );
    expect(invalidFields(allDay, NY).end).toBe(false); // a one-day event ends the day it starts
    expect(invalidFields({ ...allDay, endDate: d("2026-12-23") }, NY).end).toBe(true);
  });

  it("a script link is invalid and never sent; a padded https link is fine", () => {
    expect(invalidFields({ ...before, meetingLink: " JavaScript:alert(1)" }, NY).meetingLink).toBe(
      true,
    );
    expect(invalidFields({ ...before, meetingLink: " https://meet.example/a " }, NY)).toEqual({
      end: false,
      meetingLink: false,
      location: false,
      notes: false,
    });
    expect(invalidFields({ ...before, meetingLink: "" }, NY).meetingLink).toBe(false);
  });
  it("imported text over the limits is invalid and not sent, so the rest still saves", () => {
    const long = { ...before, notes: "n".repeat(10_001), location: "l".repeat(501) };
    expect(invalidFields(long, NY)).toMatchObject({ notes: true, location: true });
    expect(patchOf(before, { ...long, title: "Seminar" }, NY)).toEqual({ title: "Seminar" });
    // At the limit (after trimming) is fine.
    const atLimit = { ...before, notes: ` ${"n".repeat(10_000)} `, location: "l".repeat(500) };
    expect(invalidFields(atLimit, NY)).toMatchObject({ notes: false, location: false });
  });
});

describe("newEventOf", () => {
  it("what the card sends, the server's schemas accept (empty fields go as null)", () => {
    const created = newEventOf({ ...newDraft(d("2026-12-08"), 840, NY), title: "Study block" }, NY);
    expect(NewEventInputSchema.safeParse(created).success).toBe(true);
    const before = draftFrom(item(), NY);
    const cleared = patchOf(before, { ...before, location: "" }, NY);
    expect(EventPatchSchema.safeParse(cleared).success).toBe(true);
  });

  it("a new event with an end before its start keeps its one-hour length; a bad link is null", () => {
    const draft = {
      ...newDraft(d("2026-12-08"), 600, NY),
      title: "Gym",
      endMinute: 9 * 60,
      meetingLink: "data:text/html,x",
    };
    expect(newEventOf(draft, NY)).toMatchObject({
      timing: { kind: "timed", start: "2026-12-08T15:00:00Z", end: "2026-12-08T16:00:00Z" },
      meetingLink: null,
    });
  });
});

describe("the draft's repeat rule", () => {
  const never = { kind: "never" } as const;
  const weekly = (
    days: Extract<RepeatRule, { freq: "weekly" }>["days"],
    end: RepeatRule["end"] = never,
  ) => ({ freq: "weekly", interval: 1, days, weekStart: "MO", end }) as RepeatRule;
  const daily: RepeatRule = { freq: "daily", interval: 1, end: never };
  // Dec 31 at 23:59:59 in New York: a stored timed UNTIL.
  const stored = weekly(["TU", "TH"], { kind: "until", until: at("2027-01-01T04:59:59Z") });
  const series = item({ rule: stored, repeat: "Weekly on Tuesday and Thursday" });

  it("a stored until is shown as the local date it falls on; a one-off has no rule", () => {
    expect(draftFrom(series, NY).rule).toEqual(
      weekly(["TU", "TH"], { kind: "until", until: d("2026-12-31") }),
    );
    expect(draftFrom(item(), NY).rule).toBeNull();
    expect(newDraft(d("2026-12-08"), 600, NY).rule).toBeNull();
  });

  it("an unchanged rule isn't sent, whatever the order of its days or its until's form", () => {
    const before = draftFrom(series, NY);
    expect(patchOf(before, { ...before }, NY)).toBeNull();
    const reordered = weekly(["TH", "TU"], { kind: "until", until: d("2026-12-31") });
    expect(patchOf(before, { ...before, rule: reordered }, NY)).toBeNull();
  });

  it("a week start alone isn't a change at interval 1, but is every 2 weeks", () => {
    const sunday = { ...weekly(["TU"]), weekStart: "SU" } as RepeatRule;
    const before = draftFrom(item({ rule: sunday, repeat: "Weekly on Tuesday" }), NY);
    expect(patchOf(before, { ...before, rule: weekly(["TU"]) }, NY)).toBeNull();
    const biweekly = (r: RepeatRule) => ({ ...r, interval: 2 });
    const every2 = { ...before, rule: biweekly(sunday) };
    expect(patchOf(every2, { ...every2, rule: biweekly(weekly(["TU"])) }, NY)).toEqual({
      rule: biweekly(weekly(["TU"])),
    });
  });

  it("a changed rule is sent; Does not repeat is null; the patch passes the schema", () => {
    const before = draftFrom(series, NY);
    expect(patchOf(before, { ...before, rule: daily }, NY)).toEqual({ rule: daily });
    expect(patchOf(before, { ...before, rule: null }, NY)).toEqual({ rule: null });
    const oneOff = draftFrom(item(), NY);
    const made = patchOf(oneOff, { ...oneOff, rule: weekly(["TU"]) }, NY);
    expect(made).toEqual({ rule: weekly(["TU"]) });
    expect(EventPatchSchema.safeParse(made).success).toBe(true);
  });

  it("a new event sends its rule, or none", () => {
    const draft = { ...newDraft(d("2026-12-08"), 600, NY), title: "Gym" };
    const created = newEventOf({ ...draft, rule: daily }, NY);
    expect(created).toMatchObject({ rule: daily });
    expect(NewEventInputSchema.safeParse(created).success).toBe(true);
    expect(newEventOf(draft, NY)).not.toHaveProperty("rule");
  });

  it("a picked preset follows a new start; the event's own rule and a custom rule stay", () => {
    const tue = d("2026-12-08");
    const wed = d("2026-12-09");
    expect(followStart(weekly(["TU"]), null, tue, wed)).toEqual(weekly(["WE"]));
    const monthly: RepeatRule = {
      freq: "monthly",
      interval: 1,
      on: { kind: "weekday", nth: 2, day: "TU" },
      end: never,
    };
    expect(followStart(monthly, null, tue, wed)).toEqual({
      ...monthly,
      on: { kind: "weekday", nth: 2, day: "WE" },
    });
    // Moving one date of a weekly series doesn't change the series.
    expect(followStart(weekly(["TU"]), weekly(["TU"]), tue, wed)).toEqual(weekly(["TU"]));
    const custom = { ...weekly(["TU"]), interval: 2 };
    expect(followStart(custom, null, tue, wed)).toBe(custom);
    expect(followStart(null, null, tue, wed)).toBeNull();
  });
});
