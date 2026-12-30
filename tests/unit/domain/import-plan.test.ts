import { describe, expect, it } from "vitest";
import {
  isDuplicateClass,
  mapGoogleItem,
  planCanvasImport,
  planGoogleImport,
  type ImportRecord,
  type ImportStep,
} from "@/modules/integrations/domain";
import type { ImportedEventDraft } from "@/modules/integrations/domain";
import type { GoogleItem } from "@/modules/integrations/domain";
import {
  canonicalInstant,
  EventIdSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  type Instant,
} from "@/modules/shared/domain";
import { instant, makeArea, zone } from "../fixtures";

const NY = zone("America/New_York");
const TOKYO = zone("Asia/Tokyo");
const NOW = instant("2026-12-07T12:00:00Z");
const eid = (n: number) => EventIdSchema.parse(`00000000-0000-4000-8000-00000000010${n}`);
const school = makeArea({
  id: LifeAreaIdSchema.parse("00000000-0000-4000-8000-000000000201"),
  kind: "academics",
});
const gym = makeArea({
  id: LifeAreaIdSchema.parse("00000000-0000-4000-8000-000000000202"),
  kind: "fitness",
});
const calendar = { name: "Personal", defaultLifeAreaId: null, zone: NY };

const timed = (start: string, end: string, tz = NY): ImportedEventDraft["timing"] => ({
  kind: "timed",
  start: instant(start),
  end: instant(end),
  timeZone: tz,
});
const draft = (title: string, timing: ImportedEventDraft["timing"]): ImportedEventDraft => ({
  timing,
  title,
  notes: null,
  location: null,
  meetingLink: null,
  busy: true,
});
const oneOff = (id: string, d: ImportedEventDraft, icalUid: string | null = null): GoogleItem => ({
  kind: "one_off",
  externalId: id,
  icalUid,
  draft: d,
});
const series = (id: string, d: ImportedEventDraft, recurrence: string[]): GoogleItem => ({
  kind: "series",
  externalId: id,
  icalUid: null,
  draft: d,
  recurrence,
});
const occurrence = (
  id: string,
  seriesId: string,
  originalStart: string,
  d: ImportedEventDraft | null,
  updated: string | null = null,
): GoogleItem => ({
  kind: "occurrence",
  externalId: id,
  seriesExternalId: seriesId,
  originalStart: originalStart as Instant,
  updated: updated === null ? null : instant(updated),
  draft: d,
});
const record = (externalId: string, eventId: ReturnType<typeof eid> | null): ImportRecord => ({
  provider: "google",
  calendarExternalId: "cal",
  externalId,
  eventId,
  importedAt: instant("2026-11-20T00:00:00Z"),
  icalUid: null,
});

const base = {
  seen: new Map<string, ImportRecord>(),
  seenIcalUids: new Set<string>(),
  seriesImportedAt: new Map(),
  canvasCandidates: [],
  calendar,
  areas: [school, gym],
  viewerZone: TOKYO,
  now: NOW,
};
const plan = (items: GoogleItem[], over: Partial<Parameters<typeof planGoogleImport>[0]> = {}) =>
  planGoogleImport({ ...base, items, ...over });
const creates = (steps: ImportStep[]) => steps.flatMap((s) => (s.kind === "create" ? [s] : []));

// 09:00 New York, daily; 2026-11-01 is the fall-back day.
const lecture = draft("Lecture", timed("2026-10-30T13:00:00Z", "2026-10-30T14:00:00Z"));
const lectureRule = [
  "RRULE:FREQ=DAILY;COUNT=6",
  "EXDATE;TZID=America/New_York:20261102T090000",
  "RDATE;TZID=America/New_York:20261120T090000",
];

describe("planGoogleImport", () => {
  it("an unseen one-off is created with the calendar's default area, or the title's", () => {
    const d = draft("Gym session", timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"));
    const [byTitle] = creates(plan([oneOff("a", d)]));
    expect(byTitle?.key).toBe("a");
    expect(byTitle?.event).toMatchObject({
      title: "Gym session",
      lifeAreaId: gym.id,
      areaSetByUser: false,
      cancelled: false,
      rule: null,
      recurringEventId: null,
      originalStart: null,
    });
    const [byDefault] = creates(
      plan([oneOff("a", d)], { calendar: { ...calendar, defaultLifeAreaId: school.id } }),
    );
    expect(byDefault?.event.lifeAreaId).toBe(school.id);
  });

  it("a seen id is skipped without a step", () => {
    const d = draft("X", timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"));
    const seen = new Map([["a", record("a", eid(1))]]);
    expect(plan([oneOff("a", d)], { seen })).toEqual([]);
  });

  it("a series with a supported rule is created; each EXDATE becomes a cancelled exception; each RDATE a one-off", () => {
    const steps = plan([series("s", lecture, lectureRule)]);
    const [master, ex, rdate] = creates(steps);
    expect(master).toMatchObject({ key: "s", event: { rule: { freq: "daily" } } });
    // Monday 2026-11-02 09:00 EST = 14:00Z, after the fall-back.
    expect(ex).toMatchObject({
      key: "s_20261102T140000Z",
      seriesKey: "s",
      event: {
        cancelled: true,
        recurringEventId: null,
        originalStart: "2026-11-02T14:00:00Z",
        title: "Lecture",
        timing: timed("2026-11-02T14:00:00Z", "2026-11-02T15:00:00Z"),
      },
    });
    expect(rdate).toMatchObject({
      key: "s_20261120T140000Z",
      event: { rule: null, recurringEventId: null, cancelled: false },
    });
    expect(rdate?.event.timing).toEqual(timed("2026-11-20T14:00:00Z", "2026-11-20T15:00:00Z"));
    expect(steps).toHaveLength(3);
  });

  it("an all-day series keys its EXDATE by date", () => {
    const d = draft("Rent", {
      kind: "all_day",
      startDate: LocalDateSchema.parse("2026-12-01"),
      endDate: LocalDateSchema.parse("2026-12-03"),
    });
    const ex = creates(
      plan([series("r", d, ["RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;VALUE=DATE:20261208"])]),
    )[1];
    expect(ex).toMatchObject({
      key: "r_20261208",
      event: {
        cancelled: true,
        originalStart: "2026-12-08",
        timing: { kind: "all_day", startDate: "2026-12-08", endDate: "2026-12-10" },
      },
    });
  });

  it("a series with an unsupported rule asks for instances and is not recorded", () => {
    expect(plan([series("s", lecture, ["RRULE:FREQ=HOURLY"])])).toEqual([
      { kind: "instances", seriesExternalId: "s" },
    ]);
  });

  it("an occurrence changed before the series was imported becomes an exception, even arriving later", () => {
    const moved = draft("Lecture (moved)", timed("2026-11-03T16:00:00Z", "2026-11-03T17:00:00Z"));
    const occ = occurrence("s_x", "s", "2026-11-03T14:00:00Z", moved, "2026-11-10T00:00:00Z");
    // same batch as the series
    const together = plan([occ, series("s", lecture, ["RRULE:FREQ=DAILY"])]);
    expect(together[0]).toMatchObject({ kind: "create", key: "s" });
    expect(creates(together)[1]).toMatchObject({
      key: "s_x",
      seriesKey: "s",
      event: {
        cancelled: false,
        recurringEventId: null,
        originalStart: "2026-11-03T14:00:00Z",
        title: "Lecture (moved)",
        timing: moved.timing,
      },
    });
    // later batch: the series was imported on 2026-11-20
    const later = plan([occ], {
      seriesImportedAt: new Map([
        ["s", { eventId: eid(5), importedAt: instant("2026-11-20T00:00:00Z"), draft: lecture }],
      ]),
    });
    expect(creates(later)[0]).toMatchObject({
      key: "s_x",
      event: { recurringEventId: eid(5) },
    });
    expect(creates(later)[0]?.seriesKey).toBeUndefined();
  });

  it("a cancelled occurrence of an imported series copies the series' title and length", () => {
    const occ = occurrence("s_c", "s", "2026-11-04T14:00:00Z", null, "2026-11-10T00:00:00Z");
    const [step] = plan([occ], {
      seriesImportedAt: new Map([
        ["s", { eventId: eid(5), importedAt: instant("2026-11-20T00:00:00Z"), draft: lecture }],
      ]),
    });
    expect(step).toMatchObject({
      kind: "create",
      event: {
        cancelled: true,
        title: "Lecture",
        timing: timed("2026-11-04T14:00:00Z", "2026-11-04T15:00:00Z"),
        recurringEventId: eid(5),
      },
    });
  });

  it("an occurrence changed after the import is recorded and skipped; one without updated too", () => {
    const d = draft("L", timed("2026-11-03T16:00:00Z", "2026-11-03T17:00:00Z"));
    const seriesImportedAt = new Map([
      ["s", { eventId: eid(5), importedAt: instant("2026-11-20T00:00:00Z"), draft: lecture }],
    ]);
    // 2026-11-20T00:00:00.500Z is after the import by string and epoch; same instant is not after.
    const after = occurrence("o1", "s", "2026-11-03T14:00:00Z", d, "2026-11-21T00:00:00Z");
    const none = occurrence("o2", "s", "2026-11-04T14:00:00Z", d, null);
    const equal = occurrence("o3", "s", "2026-11-05T14:00:00Z", d, "2026-11-20T00:00:00Z");
    expect(plan([after, none, equal], { seriesImportedAt }).map((s) => s.kind)).toEqual([
      "record",
      "record",
      "create",
    ]);
  });

  it("compares updated and imported_at as instants, not strings", () => {
    const d = draft("L", timed("2026-11-03T16:00:00Z", "2026-11-03T17:00:00Z"));
    // string order says "...T23:00:00+..."-style forms differ; epoch says 00:30Z is before 01:00Z.
    const seriesImportedAt = new Map([
      ["s", { eventId: eid(5), importedAt: instant("2026-11-20T01:00:00Z"), draft: lecture }],
    ]);
    const occ = occurrence("o", "s", "2026-11-03T14:00:00Z", d, "2026-11-20T00:30:00Z");
    expect(plan([occ], { seriesImportedAt })[0]?.kind).toBe("create");
  });

  it("an imported series with no event (even with a draft) records its occurrence", () => {
    const occ = occurrence("o", "s", "2026-11-03T14:00:00Z", null, "2026-11-10T00:00:00Z");
    const seriesImportedAt = new Map([
      ["s", { eventId: null, importedAt: instant("2026-11-20T00:00:00Z"), draft: lecture }],
    ]);
    expect(plan([occ], { seriesImportedAt })).toEqual([{ kind: "record", key: "o" }]);
  });

  it("an unsupported master and its occurrence in one batch give instances and no occurrence step", () => {
    const occ = occurrence("o", "s", "2026-11-03T14:00:00Z", null, "2026-11-10T00:00:00Z");
    expect(plan([series("s", lecture, ["RRULE:FREQ=HOURLY"]), occ])).toEqual([
      { kind: "instances", seriesExternalId: "s" },
    ]);
  });

  it("an EXDATE/RDATE line that doesn't parse or doesn't fit the series makes it unsupported", () => {
    for (const bad of [
      "EXDATE;TZID=America/New_York:20261102T090000,garbage",
      "EXDATE;VALUE=DATE:20261102", // a date on a timed series
    ]) {
      expect(plan([series("s", lecture, ["RRULE:FREQ=DAILY", bad])])).toEqual([
        { kind: "instances", seriesExternalId: "s" },
      ]);
    }
  });

  it("an occurrence of a series not imported yet waits (not recorded)", () => {
    const occ = occurrence("o", "s", "2026-11-03T14:00:00Z", null, "2026-11-10T00:00:00Z");
    expect(plan([occ])).toEqual([{ kind: "wait", key: "o" }]);
  });

  it("an occurrence of a series the developer deleted is recorded and skipped", () => {
    const occ = occurrence("o", "s", "2026-11-03T14:00:00Z", null, "2026-11-10T00:00:00Z");
    const seriesImportedAt = new Map([
      ["s", { eventId: null, importedAt: instant("2026-11-20T00:00:00Z"), draft: null }],
    ]);
    expect(plan([occ], { seriesImportedAt })).toEqual([{ kind: "record", key: "o" }]);
  });

  it("a cancelled item with no imported series is recorded and skipped", () => {
    expect(plan([{ kind: "cancelled", externalId: "gone" }])).toEqual([
      { kind: "record", key: "gone" },
    ]);
  });

  describe("a declined occurrence", () => {
    // As Google sends it: the user's attendee entry says declined.
    const declined = mapGoogleItem(
      {
        id: "s_20261103T140000Z",
        recurringEventId: "s",
        originalStartTime: { dateTime: "2026-11-03T14:00:00Z" },
        updated: "2026-11-10T00:00:00Z",
        summary: "Lecture",
        start: { dateTime: "2026-11-03T14:00:00Z", timeZone: "America/New_York" },
        end: { dateTime: "2026-11-03T15:00:00Z", timeZone: "America/New_York" },
        attendees: [{ self: true, responseStatus: "declined" }],
      },
      NY,
    );

    it("of a series in the batch is a cancelled exception", () => {
      const steps = plan([series("s", lecture, ["RRULE:FREQ=DAILY"]), declined]);
      expect(creates(steps)[1]).toMatchObject({
        key: "s_20261103T140000Z",
        seriesKey: "s",
        event: {
          cancelled: true,
          originalStart: "2026-11-03T14:00:00Z",
          timing: timed("2026-11-03T14:00:00Z", "2026-11-03T15:00:00Z"),
        },
      });
    });

    it("declined after the series was imported is recorded, so the occurrence stays", () => {
      const seriesImportedAt = new Map([
        ["s", { eventId: eid(5), importedAt: instant("2026-11-09T00:00:00Z"), draft: lecture }],
      ]);
      expect(plan([declined], { seriesImportedAt })).toEqual([
        { kind: "record", key: "s_20261103T140000Z" },
      ]);
    });
  });

  describe("an occurrence moved between timed and all-day", () => {
    const rent = draft("Rent", {
      kind: "all_day",
      startDate: LocalDateSchema.parse("2026-11-01"),
      endDate: LocalDateSchema.parse("2026-11-02"),
    });

    it("cancels its timed slot and imports the all-day copy as a one-off", () => {
      const allDay = draft("Lecture (all day)", {
        kind: "all_day",
        startDate: LocalDateSchema.parse("2026-11-03"),
        endDate: LocalDateSchema.parse("2026-11-04"),
      });
      const occ = occurrence("s_x", "s", "2026-11-03T14:00:00Z", allDay, "2026-11-10T00:00:00Z");
      const steps = plan([series("s", lecture, ["RRULE:FREQ=DAILY"]), occ]);
      expect(creates(steps).slice(1)).toEqual([
        expect.objectContaining({
          key: "s_x",
          seriesKey: "s",
          event: expect.objectContaining({
            cancelled: true,
            title: "Lecture",
            originalStart: "2026-11-03T14:00:00Z",
            timing: timed("2026-11-03T14:00:00Z", "2026-11-03T15:00:00Z"),
          }),
        }),
        {
          kind: "create",
          key: "s_x#moved",
          event: expect.objectContaining({
            cancelled: false,
            title: "Lecture (all day)",
            originalStart: null,
            recurringEventId: null,
            timing: allDay.timing,
          }),
        },
      ]);
    });

    it("cancels its all-day slot and imports the timed copy as a one-off, for a stored series", () => {
      const at = timed("2026-11-03T15:00:00Z", "2026-11-03T16:00:00Z");
      const occ = occurrence(
        "r_x",
        "r",
        "2026-11-03",
        draft("Rent call", at),
        "2026-11-10T00:00:00Z",
      );
      const seriesImportedAt = new Map([
        ["r", { eventId: eid(6), importedAt: instant("2026-11-20T00:00:00Z"), draft: rent }],
      ]);
      expect(plan([occ], { seriesImportedAt })).toEqual([
        expect.objectContaining({
          key: "r_x",
          event: expect.objectContaining({
            cancelled: true,
            recurringEventId: eid(6),
            originalStart: "2026-11-03",
            timing: { kind: "all_day", startDate: "2026-11-03", endDate: "2026-11-04" },
          }),
        }),
        {
          kind: "create",
          key: "r_x#moved",
          event: expect.objectContaining({
            originalStart: null,
            recurringEventId: null,
            timing: at,
          }),
        },
      ]);
    });
  });

  it("a declined invite gives no step (not recorded)", () => {
    expect(plan([{ kind: "declined", externalId: "d" }, { kind: "skip" }])).toEqual([]);
  });

  it("an iCalUID already imported from another calendar is recorded and skipped", () => {
    const d = draft("Invite", timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"));
    const steps = plan([oneOff("a", d, "uid-1"), series("s", lecture, ["RRULE:FREQ=DAILY"])], {
      seenIcalUids: new Set(["uid-1"]),
    });
    expect(steps).toEqual([
      { kind: "record", key: "a" },
      expect.objectContaining({ kind: "create", key: "s" }),
    ]);
  });

  it("a master with an EXDATE, and a cancelled occurrence of that instance later, gives no second step", () => {
    const first = plan([series("s", lecture, lectureRule)]);
    const seen = new Map(creates(first).map((c) => [c.key, record(c.key, eid(1))]));
    const later = occurrence("s_20261102T140000Z", "s", "2026-11-02T14:00:00Z", null, null);
    expect(plan([later], { seen })).toEqual([]);
  });

  it("an explicit occurrence beats the EXDATE-synthesized step in one batch; one exception per instance", () => {
    const moved = draft("Moved", timed("2026-11-02T20:00:00Z", "2026-11-02T21:00:00Z"));
    const occ = occurrence(
      "s_20261102T140000Z",
      "s",
      "2026-11-02T14:00:00Z",
      moved,
      "2026-11-01T00:00:00Z",
    );
    const steps = creates(plan([series("s", lecture, lectureRule), occ]));
    const forInstance = steps.filter((c) => c.event.originalStart === "2026-11-02T14:00:00Z");
    expect(forInstance).toHaveLength(1);
    expect(forInstance[0]?.event.cancelled).toBe(false);
    expect(forInstance[0]?.event.title).toBe("Moved");
    // a differently named item for the same instance also does not duplicate it
    const odd = occurrence("odd-id", "s", "2026-11-02T14:00:00Z", null, "2026-11-01T00:00:00Z");
    const again = creates(plan([series("s", lecture, lectureRule), occ, odd]));
    expect(again.filter((c) => c.event.originalStart === "2026-11-02T14:00:00Z")).toHaveLength(1);
  });

  it("two items sharing a key give one step: the first wins", () => {
    const a = draft("First", timed("2026-12-08T15:00:00Z", "2026-12-08T16:00:00Z"));
    const b = draft("Second", timed("2026-12-09T15:00:00Z", "2026-12-09T16:00:00Z"));
    const steps = creates(plan([oneOff("k", a), oneOff("k", b)]));
    expect(steps.map((s) => s.event.title)).toEqual(["First"]);
  });

  describe("replacing Canvas duplicates", () => {
    const range = { start: instant("2026-12-08T19:35:00Z"), end: instant("2026-12-08T21:15:00Z") };
    const google = draft("Databases", {
      kind: "timed",
      start: range.start,
      end: range.end,
      timeZone: NY,
    });
    const canvasTitle = "CS3200 Intro to Databases Sec 03 [CS3200.MERGED.202710]";

    it("a Google event matching an unedited Canvas event replaces it; an edited one is kept beside it", () => {
      const steps = plan([oneOff("g", google)], {
        canvasCandidates: [
          { id: eid(1), title: canvasTitle, range, edited: false, areas: null },
          { id: eid(2), title: canvasTitle, range, edited: true, areas: null },
        ],
      });
      expect(steps).toEqual([
        expect.objectContaining({ kind: "create", key: "g" }),
        { kind: "replace", eventId: eid(1) },
      ]);
    });

    it("a Google one-off replacing a sorted Canvas copy takes its main and extras, as the user's", () => {
      const steps = creates(
        plan([oneOff("g", google)], {
          canvasCandidates: [
            {
              id: eid(1),
              title: canvasTitle,
              range,
              edited: false,
              areas: { lifeAreaId: school.id, alsoLifeAreaIds: [gym.id] },
            },
          ],
        }),
      );
      expect(steps[0]?.event).toMatchObject({
        lifeAreaId: school.id,
        alsoLifeAreaIds: [gym.id],
        areaSetByUser: true,
        areaGuess: null,
      });
    });

    it("replacing an unsorted Canvas copy keeps the Google event's own areas", () => {
      const [step] = creates(
        plan([oneOff("g", google)], {
          canvasCandidates: [{ id: eid(1), title: canvasTitle, range, edited: false, areas: null }],
        }),
      );
      expect(step?.event).toMatchObject({ alsoLifeAreaIds: [], areaSetByUser: false });
    });

    it("a series replaces a Canvas event on one of its occurrences, once", () => {
      const weekly = draft("Databases", {
        kind: "timed",
        start: instant("2026-12-01T19:35:00Z"),
        end: instant("2026-12-01T21:15:00Z"),
        timeZone: NY,
      });
      const steps = plan([series("s", weekly, ["RRULE:FREQ=WEEKLY"])], {
        canvasCandidates: [{ id: eid(1), title: canvasTitle, range, edited: false, areas: null }],
      });
      expect(steps.filter((s) => s.kind === "replace")).toEqual([
        { kind: "replace", eventId: eid(1) },
      ]);
    });

    const weekly = draft("Databases", {
      kind: "timed",
      start: instant("2026-12-01T19:35:00Z"),
      end: instant("2026-12-01T21:15:00Z"),
      timeZone: NY,
    });
    const candidate = { id: eid(1), title: canvasTitle, range, edited: false, areas: null };

    it("no replace when Google cancelled that occurrence, or an EXDATE removes the slot", () => {
      const cancelled = occurrence(
        "s_c",
        "s",
        "2026-12-08T19:35:00Z",
        null,
        "2026-12-01T00:00:00Z",
      );
      const a = plan([series("s", weekly, ["RRULE:FREQ=WEEKLY"]), cancelled], {
        canvasCandidates: [candidate],
      });
      expect(a.some((s) => s.kind === "replace")).toBe(false);
      const b = plan(
        [
          series("s", weekly, [
            "RRULE:FREQ=WEEKLY",
            "EXDATE;TZID=America/New_York:20261208T143500",
          ]),
        ],
        { canvasCandidates: [candidate] },
      );
      expect(b.some((s) => s.kind === "replace")).toBe(false);
    });

    it("a moved occurrence replaces a Canvas event at its new time, and frees the old slot", () => {
      const moved = occurrence(
        "s_m",
        "s",
        "2026-12-01T19:35:00Z",
        draft("Databases", { kind: "timed", ...range, timeZone: NY }),
        "2026-12-01T00:00:00Z",
      );
      const oldSlot = {
        ...candidate,
        id: eid(2),
        range: {
          start: weekly.timing.kind === "timed" ? weekly.timing.start : range.start,
          end: weekly.timing.kind === "timed" ? weekly.timing.end : range.end,
        },
      };
      const steps = plan([series("s", weekly, ["RRULE:FREQ=DAILY;COUNT=1"]), moved], {
        canvasCandidates: [candidate, oldSlot],
      });
      expect(steps.filter((s) => s.kind === "replace")).toEqual([
        { kind: "replace", eventId: eid(1) },
      ]);
    });

    describe("a series over Canvas weeks the user sorted", () => {
      const friends = makeArea({
        id: LifeAreaIdSchema.parse("00000000-0000-4000-8000-000000000203"),
        kind: "relationships",
        name: "Friends",
      });
      // Wednesdays 10:00 New York; DST starts 2027-03-14, between weeks 3 and 4.
      const quiz = draft("Weekly Quiz", timed("2027-02-24T15:00:00Z", "2027-02-24T15:30:00Z"));
      const weekStarts = [
        "2027-02-24T15:00:00Z",
        "2027-03-03T15:00:00Z",
        "2027-03-10T15:00:00Z", // week 3, EST
        "2027-03-17T14:00:00Z",
        "2027-03-24T14:00:00Z", // week 5, EDT
      ];
      const canvasWeek = (
        n: number,
        areas: { lifeAreaId: typeof school.id; alsoLifeAreaIds: (typeof school.id)[] } | null,
        start = weekStarts[n - 1]!,
      ) => ({
        id: eid(n),
        title: "Weekly Quiz [CS1800.MERGED.202730]",
        range: { start: instant(start), end: canonicalInstant(Date.parse(start) + 30 * 60_000) },
        edited: false,
        areas,
      });
      const quizSeries = series("q", quiz, ["RRULE:FREQ=WEEKLY;COUNT=10"]);

      it("a Google series replacing two sorted Canvas weeks keeps each week's areas as a one-week exception", () => {
        const steps = plan([quizSeries], {
          areas: [school, gym, friends],
          canvasCandidates: [
            canvasWeek(1, null),
            canvasWeek(2, null),
            canvasWeek(3, { lifeAreaId: school.id, alsoLifeAreaIds: [friends.id] }),
            canvasWeek(4, null),
            canvasWeek(5, { lifeAreaId: school.id, alsoLifeAreaIds: [] }),
          ],
        });
        expect(steps.filter((s) => s.kind === "replace")).toHaveLength(5);
        const [master, ...exceptions] = creates(steps);
        expect(master).toMatchObject({ key: "q", event: { areaSetByUser: false } });
        expect(exceptions).toEqual([
          {
            kind: "create",
            key: "q_20270310T150000Z",
            seriesKey: "q",
            event: expect.objectContaining({
              title: "Weekly Quiz",
              timing: timed("2027-03-10T15:00:00Z", "2027-03-10T15:30:00Z"),
              originalStart: instant("2027-03-10T15:00:00Z"),
              recurringEventId: null,
              cancelled: false,
              rule: null,
              lifeAreaId: school.id,
              alsoLifeAreaIds: [friends.id],
              areaSetByUser: true,
              areaGuess: null,
            }),
          },
          {
            kind: "create",
            key: "q_20270324T140000Z",
            seriesKey: "q",
            event: expect.objectContaining({
              timing: timed("2027-03-24T14:00:00Z", "2027-03-24T14:30:00Z"),
              originalStart: instant("2027-03-24T14:00:00Z"),
              lifeAreaId: school.id,
              alsoLifeAreaIds: [],
              areaSetByUser: true,
              areaGuess: null,
            }),
          },
        ]);
      });

      it("unsorted Canvas weeks replaced by a series get no exception", () => {
        const steps = plan([quizSeries], {
          canvasCandidates: [1, 2, 3, 4, 5].map((n) => canvasWeek(n, null)),
        });
        expect(steps.filter((s) => s.kind === "replace")).toHaveLength(5);
        expect(creates(steps).map((s) => s.key)).toEqual(["q"]);
      });

      it("a sorted week that Google already sent as a moved occurrence gets the areas on that occurrence, not a second exception", () => {
        // Week 3 moved to Thursday; the user sorted the Canvas copy at the new time.
        const moved = occurrence(
          "q_20270310T150000Z",
          "q",
          "2027-03-10T15:00:00Z",
          draft("Weekly Quiz", timed("2027-03-11T15:00:00Z", "2027-03-11T15:30:00Z")),
          "2026-12-01T00:00:00Z",
        );
        const steps = plan([quizSeries, moved], {
          areas: [school, gym, friends],
          canvasCandidates: [
            canvasWeek(3, { lifeAreaId: school.id, alsoLifeAreaIds: [friends.id] }, weekStarts[2]),
            canvasWeek(
              6,
              { lifeAreaId: school.id, alsoLifeAreaIds: [friends.id] },
              "2027-03-11T15:00:00Z",
            ),
          ],
        });
        // The old Wednesday slot is no occurrence any more, so its Canvas copy stays.
        expect(steps.filter((s) => s.kind === "replace")).toEqual([
          { kind: "replace", eventId: eid(6) },
        ]);
        const [, ...exceptions] = creates(steps);
        expect(exceptions).toEqual([
          {
            kind: "create",
            key: "q_20270310T150000Z",
            seriesKey: "q",
            event: expect.objectContaining({
              timing: timed("2027-03-11T15:00:00Z", "2027-03-11T15:30:00Z"),
              originalStart: "2027-03-10T15:00:00Z",
              cancelled: false,
              lifeAreaId: school.id,
              alsoLifeAreaIds: [friends.id],
              areaSetByUser: true,
              areaGuess: null,
            }),
          },
        ]);
      });
    });

    it("never replaces for a seen or skipped key, or twice for one Canvas event", () => {
      const candidates = [{ id: eid(1), title: canvasTitle, range, edited: false, areas: null }];
      expect(
        plan([oneOff("g", google)], {
          canvasCandidates: candidates,
          seen: new Map([["g", record("g", eid(9))]]),
        }),
      ).toEqual([]);
      expect(
        plan([oneOff("g", google, "u")], {
          canvasCandidates: candidates,
          seenIcalUids: new Set(["u"]),
        }),
      ).toEqual([{ kind: "record", key: "g" }]);
      const twice = plan([oneOff("g1", google), oneOff("g2", google)], {
        canvasCandidates: candidates,
      });
      expect(twice.filter((s) => s.kind === "replace")).toHaveLength(1);
    });
  });
});

describe("planCanvasImport", () => {
  const range = { start: instant("2026-12-08T19:35:00Z"), end: instant("2026-12-08T21:15:00Z") };
  const canvasDraft = draft("CS3200 Intro to Databases Sec 03 [CS3200.MERGED.202710]", {
    kind: "timed",
    start: range.start,
    end: range.end,
    timeZone: NY,
  });
  const input = {
    items: [{ externalId: "c1", draft: canvasDraft }],
    seen: new Map<string, ImportRecord>(),
    existing: [] as { title: string; range: typeof range }[],
    calendar: { ...calendar, defaultLifeAreaId: school.id },
    areas: [school],
    viewerZone: TOKYO,
  };

  it("a Canvas event matching an event or series occurrence is recorded with no event", () => {
    const steps = planCanvasImport({
      ...input,
      existing: [{ title: "Databases", range }],
    });
    expect(steps).toEqual([{ kind: "record", key: "c1" }]);
  });

  it("an unmatched Canvas event is created, once per id, unless seen", () => {
    const dup = { externalId: "c1", draft: { ...canvasDraft, title: "Other" } };
    const steps = planCanvasImport({ ...input, items: [...input.items, dup] });
    expect(creates(steps)).toHaveLength(1);
    expect(creates(steps)[0]?.event).toMatchObject({ lifeAreaId: school.id, areaSetByUser: false });
    const seen = new Map([["c1", record("c1", eid(1))]]);
    expect(planCanvasImport({ ...input, seen })).toEqual([]);
  });
});

describe("isDuplicateClass", () => {
  const range = { start: instant("2026-12-08T19:35:00Z"), end: instant("2026-12-08T21:15:00Z") };
  const canvasTitle = "CS3200 Intro to Databases Sec 03 [CS3200.MERGED.202710]";

  it("matches a shared 4+ letter word at the same range, not a different end or weak overlap", () => {
    expect(isDuplicateClass({ title: "Databases", range }, { title: canvasTitle, range })).toBe(
      true,
    );
    expect(isDuplicateClass({ title: "DATABASES", range }, { title: canvasTitle, range })).toBe(
      true,
    );
    const later = { ...range, end: instant("2026-12-08T21:16:00Z") };
    expect(
      isDuplicateClass({ title: "Databases", range: later }, { title: canvasTitle, range }),
    ).toBe(false);
    // the spec has no stop list: a shared 5-letter word like "Intro" counts
    expect(isDuplicateClass({ title: "Intro", range }, { title: canvasTitle, range })).toBe(true);
    expect(isDuplicateClass({ title: "Sec 03", range }, { title: canvasTitle, range })).toBe(false);
    expect(isDuplicateClass({ title: "MERGED lab", range }, { title: canvasTitle, range })).toBe(
      false,
    );
  });
});
