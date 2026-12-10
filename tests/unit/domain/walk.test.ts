import { describe, expect, it } from "vitest";
import {
  ESTIMATED_WALK_MINUTES,
  pairsInUse,
  walkBetween,
  type PlaceWalk,
  type Place,
} from "@/modules/basics/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import { PlaceIdSchema, type Instant, type LocalDate } from "@/modules/shared/domain";

const id = (n: number) => PlaceIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const [home, library, richards] = [id(1), id(2), id(3)];

function place(pid: Place["id"], key: string, isHome = false): Place {
  return {
    id: pid,
    name: key,
    key,
    isHome,
    address: null,
    lat: null,
    lng: null,
    geocoded: false,
    source: "seen",
  };
}
const places = [
  place(home, "home", true),
  place(library, "snell library"),
  place(richards, "richards hall"),
];

function item(location: string | null, hour: number, over: Partial<CalendarItem> = {}) {
  const at = (h: number) => `2026-03-02T${String(h).padStart(2, "0")}:00:00.000Z` as Instant;
  return {
    kind: "event",
    location,
    busy: true,
    timing: { kind: "timed", start: at(hour), end: at(hour + 1) },
    ...over,
  } as CalendarItem;
}
const day = (...timed: CalendarItem[]) =>
  ({ date: "2026-03-02" as LocalDate, allDay: [], timed, due: [] }) satisfies CalendarDay;

describe("walkBetween", () => {
  const w = (a: Place["id"], b: Place["id"], minutes: number, source: PlaceWalk["source"]) => ({
    a: a < b ? a : b,
    b: a < b ? b : a,
    minutes,
    source,
  });

  it("estimates 15 minutes with no rows", () => {
    expect(walkBetween(home, library, [])).toEqual({ minutes: 15, source: "estimate" });
    expect(ESTIMATED_WALK_MINUTES).toBe(15);
  });

  it("prefers yours over maps, whichever order the ids are asked in", () => {
    const rows = [w(home, library, 9, "maps"), w(home, library, 4, "you")];
    expect(walkBetween(library, home, rows)).toEqual({ minutes: 4, source: "you" });
    expect(walkBetween(home, library, rows)).toEqual({ minutes: 4, source: "you" });
    expect(walkBetween(home, library, [rows[0]!])).toEqual({ minutes: 9, source: "maps" });
  });
});

describe("pairsInUse", () => {
  it("pairs consecutive placed items with Home around them, deduplicated", () => {
    const d = day(
      item("Snell Library", 9),
      item("Richards Hall 310", 11),
      item("https://zoom.us/j/1", 13),
      item("Snell Library 2F", 15),
    );
    const pairs = pairsInUse([d], places);
    const norm = (a: Place["id"], b: Place["id"]) => (a < b ? [a, b] : [b, a]);
    expect(pairs).toHaveLength(2);
    expect(pairs).toContainEqual(norm(home, library));
    expect(pairs).toContainEqual(norm(library, richards));
  });

  it("skips free, unplaced and same-place neighbours; no Home means no Home pairs", () => {
    const noHome = places.slice(1);
    const d = day(
      item("Snell Library", 9),
      item("Snell Library", 10),
      item("Richards Hall", 11, { busy: false }),
      item("TBD", 12),
    );
    expect(pairsInUse([d], noHome)).toEqual([]);
  });
});
