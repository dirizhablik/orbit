process.env.TZ = "Asia/Tokyo"; // nothing here may depend on the machine's zone

import { describe, expect, it } from "vitest";
import {
  draftFrom,
  newDraft,
  patchOf,
  timingOf,
  withStart,
  type Draft,
} from "@/components/editor/draft";
import { applyPending } from "@/components/editor/pending";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain";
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
});

describe("applyPending", () => {
  const day = (date: string, timed: CalendarItem[]): CalendarDay => ({
    date: d(date),
    allDay: [],
    timed,
    due: [],
  });
  const a = item();
  const b = item({
    key: "event:2",
    title: "Gym",
    timing: { kind: "timed", start: at("2026-12-08T20:00:00Z"), end: at("2026-12-08T21:00:00Z") },
  });
  const days = [day("2026-12-08", [a, b]), day("2026-12-09", [])];

  it("replaces, moves, deletes and adds items", () => {
    const moved: CalendarItem = {
      ...a,
      title: "Moved",
      timing: { kind: "timed", start: at("2026-12-09T14:00:00Z"), end: at("2026-12-09T15:00:00Z") },
    };
    const created = item({
      key: "new:1",
      title: "New",
      timing: { kind: "all_day", startDate: d("2026-12-08"), endDate: d("2026-12-10") },
    });
    const result = applyPending(
      days,
      { updated: new Map([[a.key, moved]]), deleted: new Set([b.key]), created: [created] },
      NY,
    );
    expect(result.map((x) => x.timed.map((i) => i.title))).toEqual([[], ["Moved"]]);
    expect(result.map((x) => x.allDay.map((i) => i.title))).toEqual([["New"], ["New"]]);
  });

  it("keeps timed items sorted by start", () => {
    const early = {
      ...b,
      title: "Early",
      timing: { ...a.timing, start: at("2026-12-08T13:00:00Z") },
    };
    const result = applyPending(
      days,
      { updated: new Map([[b.key, early as CalendarItem]]), deleted: new Set(), created: [] },
      NY,
    );
    expect(result[0]!.timed.map((i) => i.title)).toEqual(["Early", "Lecture"]);
  });

  it("returns the same days when nothing is pending", () => {
    expect(applyPending(days, { updated: new Map(), deleted: new Set(), created: [] }, NY)).toBe(
      days,
    );
  });
});
