import { describe, expect, it } from "vitest";
import { mapGoogleItem } from "@/modules/integrations/domain";
import list from "../../fixtures/google/events-list.json";
import incremental from "../../fixtures/google/events-incremental.json";
import { zone } from "../fixtures";

const chicago = zone("America/Chicago");
const item = (id: string) => {
  const found = list.items.find((event) => event.id === id);
  if (!found) throw new Error(`fixture ${id} missing`);
  return found;
};
const upsert = (raw: unknown, calendarZone = chicago) => {
  const result = mapGoogleItem(raw, calendarZone);
  if (result.kind !== "one_off") throw new Error(`expected one_off, got ${result.kind}`);
  return result.draft;
};

describe("mapGoogleItem", () => {
  it("maps a timed event with its own zone", () => {
    expect(upsert(item("timed1abc"), zone("Europe/Berlin"))).toEqual({
      timing: {
        kind: "timed",
        start: "2026-11-02T15:00:00Z",
        end: "2026-11-02T16:30:00Z",
        timeZone: "America/Chicago",
      },
      title: "Chem lab",
      notes: "Bring goggles",
      location: "Science Hall 120",
      meetingLink: null,
      busy: true,
    });
  });

  it("maps an all-day multi-day event with exclusive end", () => {
    expect(upsert(item("allday2def")).timing).toEqual({
      kind: "all_day",
      startDate: "2026-11-05",
      endDate: "2026-11-08",
    });
  });

  it("maps a declined invite to declined", () => {
    expect(mapGoogleItem(item("declined3ghi"), chicago)).toEqual({
      kind: "declined",
      externalId: "declined3ghi",
    });
  });

  it("skips working-location and birthday events", () => {
    expect(mapGoogleItem(item("workloc4jkl"), chicago)).toEqual({ kind: "skip" });
    expect(mapGoogleItem(item("birthday5mno"), chicago)).toEqual({ kind: "skip" });
  });

  it("maps a transparent event as not busy", () => {
    expect(upsert(item("allday2def")).busy).toBe(false);
  });

  it("maps an incremental cancelled stub to cancelled", () => {
    expect(mapGoogleItem(incremental.items[0], chicago)).toEqual({
      kind: "cancelled",
      externalId: "timed1abc",
    });
  });

  it("titles a summary-less event Busy", () => {
    expect(upsert(item("freebusy6pqr")).title).toBe("Busy");
  });

  it("uses the calendar zone when the event has none", () => {
    expect(upsert(item("nozone7stu"), zone("America/New_York")).timing).toEqual({
      kind: "timed",
      start: "2026-11-04T20:00:00Z",
      end: "2026-11-04T21:00:00Z",
      timeZone: "America/New_York",
    });
  });

  it("skips malformed events instead of failing the calendar", () => {
    expect(mapGoogleItem(null, chicago)).toEqual({ kind: "skip" });
    expect(mapGoogleItem({ id: "x", status: "confirmed" }, chicago)).toEqual({ kind: "skip" });
  });

  it("gives a zero-length timed event one hour, like Canvas", () => {
    expect(upsert(item("deadline8vwx")).timing).toEqual({
      kind: "timed",
      start: "2026-11-07T05:59:00Z",
      end: "2026-11-07T06:59:00Z",
      timeZone: "America/Chicago",
    });
    const backwards = { ...item("timed1abc"), end: { dateTime: "2026-11-02T08:00:00-06:00" } };
    expect(upsert(backwards).timing).toMatchObject({
      start: "2026-11-02T15:00:00Z",
      end: "2026-11-02T16:00:00Z",
    });
  });

  it("gives an all-day event ending on (or before) its start one day, across month end", () => {
    expect(upsert(item("sameday9yza")).timing).toEqual({
      kind: "all_day",
      startDate: "2026-11-30",
      endDate: "2026-12-01",
    });
    const backwards = { ...item("sameday9yza"), end: { date: "2026-11-28" } };
    expect(upsert(backwards).timing).toMatchObject({ endDate: "2026-12-01" });
  });

  it("carries the external and iCal ids on a one-off", () => {
    expect(mapGoogleItem(item("timed1abc"), chicago)).toMatchObject({
      kind: "one_off",
      externalId: "timed1abc",
      icalUid: "timed1abc@google.com",
    });
  });
});

describe("mapGoogleItem series and occurrences", () => {
  const master = {
    id: "m1",
    iCalUID: "m1@google.com",
    summary: "Standup",
    start: { dateTime: "2026-12-01T09:15:00-05:00", timeZone: "America/New_York" },
    end: { dateTime: "2026-12-01T09:30:00-05:00" },
    recurrence: ["RRULE:FREQ=DAILY;COUNT=5", "EXDATE;TZID=America/New_York:20261203T091500"],
  };
  const change = {
    id: "m1_20261215T141500Z",
    recurringEventId: "m1",
    originalStartTime: { dateTime: "2026-12-15T09:15:00-05:00" },
    updated: "2026-12-10T12:00:00.250Z",
    summary: "Standup (moved)",
    start: { dateTime: "2026-12-15T10:00:00-05:00" },
    end: { dateTime: "2026-12-15T10:15:00-05:00" },
  };

  it("maps a master to a series with its raw recurrence lines", () => {
    expect(mapGoogleItem(master, chicago)).toMatchObject({
      kind: "series",
      externalId: "m1",
      icalUid: "m1@google.com",
      recurrence: master.recurrence,
    });
  });

  it("maps a changed occurrence with its original start and updated, in canonical form", () => {
    expect(mapGoogleItem(change, chicago)).toMatchObject({
      kind: "occurrence",
      externalId: "m1_20261215T141500Z",
      seriesExternalId: "m1",
      originalStart: "2026-12-15T14:15:00Z",
      updated: "2026-12-10T12:00:00.250Z",
      draft: { title: "Standup (moved)" },
    });
  });

  it("maps an all-day occurrence original start to a date", () => {
    const allDay = { ...change, originalStartTime: { date: "2026-12-15" } };
    expect(mapGoogleItem(allDay, chicago)).toMatchObject({ originalStart: "2026-12-15" });
  });

  it("maps a cancelled occurrence to a null draft", () => {
    const { summary: _s, start: _a, end: _b, ...stub } = change;
    expect(mapGoogleItem({ ...stub, status: "cancelled" }, chicago)).toMatchObject({
      kind: "occurrence",
      seriesExternalId: "m1",
      draft: null,
    });
  });

  it("maps an occurrence the user declined to a cancelled occurrence", () => {
    const declined = { ...change, attendees: [{ self: true, responseStatus: "declined" }] };
    expect(mapGoogleItem(declined, chicago)).toEqual({
      kind: "occurrence",
      externalId: "m1_20261215T141500Z",
      seriesExternalId: "m1",
      originalStart: "2026-12-15T14:15:00Z",
      updated: "2026-12-10T12:00:00.250Z",
      draft: null,
    });
  });

  it("skips an event past year 9999 instead of failing the sync", () => {
    const far = {
      ...change,
      start: { dateTime: "9999-12-31T23:30:00-05:00" },
      end: { dateTime: "9999-12-31T23:45:00-05:00" },
    };
    const { recurringEventId: _r, originalStartTime: _o, ...oneOff } = far;
    expect(mapGoogleItem(oneOff, chicago)).toEqual({ kind: "skip" });
    expect(mapGoogleItem(far, chicago)).toEqual({ kind: "skip" });
    const farOriginal = { ...change, originalStartTime: { dateTime: "9999-12-31T23:30:00-05:00" } };
    expect(mapGoogleItem(farOriginal, chicago)).toEqual({ kind: "skip" });
  });

  it("maps a declined master to declined, not series", () => {
    const declined = { ...master, attendees: [{ self: true, responseStatus: "declined" }] };
    expect(mapGoogleItem(declined, chicago)).toEqual({ kind: "declined", externalId: "m1" });
  });
});

describe("meeting link", () => {
  const base = {
    id: "ml1",
    summary: "Call",
    start: { dateTime: "2026-11-02T15:00:00-06:00" },
    end: { dateTime: "2026-11-02T16:00:00-06:00" },
  };
  const link = (extra: Record<string, unknown>) => upsert({ ...base, ...extra }).meetingLink;

  it("takes hangoutLink", () => {
    expect(link({ hangoutLink: "https://meet.google.com/abc" })).toBe(
      "https://meet.google.com/abc",
    );
  });
  it("falls back to the first video entry point", () => {
    expect(
      link({
        conferenceData: {
          entryPoints: [
            { entryPointType: "phone", uri: "tel:+1" },
            { entryPointType: "video", uri: "https://zoom.us/j/1" },
          ],
        },
      }),
    ).toBe("https://zoom.us/j/1");
  });
  it("refuses a script link", () => {
    expect(link({ hangoutLink: "javascript:alert(1)" })).toBeNull();
  });
  it("skips an invalid hangoutLink for a valid video entry point", () => {
    expect(
      link({
        hangoutLink: "javascript:alert(1)",
        conferenceData: { entryPoints: [{ entryPointType: "video", uri: "https://zoom.us/j/1" }] },
      }),
    ).toBe("https://zoom.us/j/1");
  });
  it("is null for a link over 2,048 characters", () => {
    expect(link({ hangoutLink: `https://${"a".repeat(2049 - 8)}` })).toBeNull();
  });
  it("is null without either field", () => {
    expect(link({})).toBeNull();
  });
});
