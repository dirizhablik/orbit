import { describe, expect, it } from "vitest";
import {
  basicsBusy,
  DEFAULT_ROUTINE,
  type BasicsContext,
  type Place,
} from "@/modules/basics/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import { wallTimeToInstant } from "@/modules/events/domain";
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
const ctx = (over: Partial<BasicsContext> = {}): BasicsContext => ({
  routine: DEFAULT_ROUTINE,
  places: [place(1, "snell library"), place(2, "richards hall")],
  walks: [],
  overrides: [],
  ...over,
});
const days = [day(item("A", "Snell Library", 540, 600), item("B", "Richards Hall", 660, 720))];

describe("basicsBusy", () => {
  it("has the three meals and the walk between places", () => {
    const busy = basicsBusy(days, ctx(), zone, now);
    expect(busy).toHaveLength(4);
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
    expect(busy).toHaveLength(3);
    expect(busy).not.toContainEqual({
      start: wallTimeToInstant(DATE, 750, zone),
      end: wallTimeToInstant(DATE, 780, zone),
    });
  });

  it("leaves out a meal that does not fit", () => {
    const full = day(item("All evening", "", 1020, 1380));
    const busy = basicsBusy([full], ctx(), zone, now);
    expect(busy).toHaveLength(2);
  });
});
