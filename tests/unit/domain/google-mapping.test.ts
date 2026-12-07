import { describe, expect, it } from "vitest";
import { mapGoogleEvent } from "@/modules/integrations/domain";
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
  const result = mapGoogleEvent(raw, calendarZone);
  if (result.kind !== "upsert") throw new Error(`expected upsert, got ${result.kind}`);
  return result.draft;
};

describe("mapGoogleEvent", () => {
  it("maps a timed event with its own zone", () => {
    expect(upsert(item("timed1abc"), zone("Europe/Berlin"))).toEqual({
      externalId: "timed1abc",
      icalUid: "timed1abc@google.com",
      etag: '"3456789012345678"',
      timing: {
        kind: "timed",
        start: "2026-11-02T15:00:00.000Z",
        end: "2026-11-02T16:30:00.000Z",
        timeZone: "America/Chicago",
      },
      title: "Chem lab",
      notes: "Bring goggles",
      location: "Science Hall 120",
      busy: true,
      cancelled: false,
    });
  });

  it("maps an all-day multi-day event with exclusive end", () => {
    expect(upsert(item("allday2def")).timing).toEqual({
      kind: "all_day",
      startDate: "2026-11-05",
      endDate: "2026-11-08",
    });
  });

  it("marks a declined invite cancelled", () => {
    expect(upsert(item("declined3ghi")).cancelled).toBe(true);
    expect(upsert(item("timed1abc")).cancelled).toBe(false);
  });

  it("skips working-location and birthday events", () => {
    expect(mapGoogleEvent(item("workloc4jkl"), chicago)).toEqual({ kind: "skip" });
    expect(mapGoogleEvent(item("birthday5mno"), chicago)).toEqual({ kind: "skip" });
  });

  it("maps a transparent event as not busy", () => {
    expect(upsert(item("allday2def")).busy).toBe(false);
  });

  it("maps an incremental cancelled stub to cancel", () => {
    expect(mapGoogleEvent(incremental.items[0], chicago)).toEqual({
      kind: "cancel",
      externalId: "timed1abc",
    });
  });

  it("titles a summary-less event Busy", () => {
    expect(upsert(item("freebusy6pqr")).title).toBe("Busy");
  });

  it("uses the calendar zone when the event has none", () => {
    expect(upsert(item("nozone7stu"), zone("America/New_York")).timing).toEqual({
      kind: "timed",
      start: "2026-11-04T20:00:00.000Z",
      end: "2026-11-04T21:00:00.000Z",
      timeZone: "America/New_York",
    });
  });

  it("skips malformed events instead of failing the calendar", () => {
    expect(mapGoogleEvent(null, chicago)).toEqual({ kind: "skip" });
    expect(mapGoogleEvent({ id: "x", status: "confirmed" }, chicago)).toEqual({ kind: "skip" });
  });

  it("gives a zero-length timed event one hour, like Canvas", () => {
    expect(upsert(item("deadline8vwx")).timing).toEqual({
      kind: "timed",
      start: "2026-11-07T05:59:00.000Z",
      end: "2026-11-07T06:59:00.000Z",
      timeZone: "America/Chicago",
    });
    const backwards = { ...item("timed1abc"), end: { dateTime: "2026-11-02T08:00:00-06:00" } };
    expect(upsert(backwards).timing).toMatchObject({
      start: "2026-11-02T15:00:00.000Z",
      end: "2026-11-02T16:00:00.000Z",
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
});
