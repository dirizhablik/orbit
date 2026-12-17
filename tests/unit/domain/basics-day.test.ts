import { describe, expect, it } from "vitest";
import {
  basicsBusy,
  DEFAULT_ROUTINE,
  type BasicsContext,
  type Place,
} from "@/modules/basics/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { PlaceIdSchema, TimeZoneIdSchema, type LocalDate } from "@/modules/shared/domain";

const zone = TimeZoneIdSchema.parse("America/New_York");
const DATE = "2026-12-09" as LocalDate;
const now = wallTimeToInstant(DATE, 0, zone);
const pid = (n: number) => PlaceIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const place = (n: number, key: string): Place => ({
  id: pid(n),
  name: key,
  key,
  isHome: false,
  address: null,
  lat: null,
  lng: null,
  geocoded: false,
  source: "seen",
});
const item = (title: string, location: string, from: number, to: number): CalendarItem =>
  ({
    key: `event:${title}`,
    kind: "event",
    title,
    location,
    busy: true,
    timing: {
      kind: "timed",
      start: wallTimeToInstant(DATE, from, zone),
      end: wallTimeToInstant(DATE, to, zone),
    },
  }) as CalendarItem;
const day = (...timed: CalendarItem[]): CalendarDay => ({ date: DATE, allDay: [], timed, due: [] });
const timed = (date: LocalDate, from: number, to: number) => ({
  start: wallTimeToInstant(date, from, zone),
  end: wallTimeToInstant(date, to, zone),
});
const ctx = (over: Partial<BasicsContext> = {}): BasicsContext => ({
  routine: DEFAULT_ROUTINE,
  places: [place(1, "snell library"), place(2, "richards hall")],
  walks: [],
  overrides: [],
  sleepOverrides: [],
  ...over,
});
const days = [day(item("A", "Snell Library", 540, 600), item("B", "Richards Hall", 660, 720))];

describe("basicsBusy", () => {
  it("has the three meals, the walk between places, both nights and wind-down", () => {
    const busy = basicsBusy(days, ctx(), zone, now);
    expect(busy).toHaveLength(7);
    expect(busy).toContainEqual({
      start: wallTimeToInstant(DATE, 750, zone),
      end: wallTimeToInstant(DATE, 780, zone),
    });
  });

  it("leaves out a skipped meal and keeps the walks", () => {
    const busy = basicsBusy(
      days,
      ctx({ overrides: [{ date: DATE, meal: "lunch", skipped: true, movedMinute: null }] }),
      zone,
      now,
    );
    expect(busy).toHaveLength(6);
    expect(busy).not.toContainEqual({
      start: wallTimeToInstant(DATE, 750, zone),
      end: wallTimeToInstant(DATE, 780, zone),
    });
  });

  it("leaves out a meal that does not fit", () => {
    const full = day(item("All evening", "", 1020, 1380));
    const busy = basicsBusy([full], ctx(), zone, now);
    expect(busy).toHaveLength(5);
  });

  it("has sleep and wind-down, placed around the next day's items", () => {
    const next = addDays(DATE, 1);
    const early: CalendarDay = {
      date: next,
      allDay: [],
      timed: [{ ...item("Class", "", 0, 60), timing: { kind: "timed", ...timed(next, 360, 420) } }],
      due: [],
    };
    const busy = basicsBusy([day(), early], ctx({ places: [] }), zone, now);
    expect(busy).toContainEqual(timed(DATE, 0, 480)); // last night's
    expect(busy).toContainEqual(timed(DATE, 1320, 1800)); // bed 22:00 for the 06:00 class
    expect(busy).toContainEqual(timed(DATE, 1260, 1320)); // wind-down follows it
  });
});
