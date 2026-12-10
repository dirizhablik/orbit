import { describe, expect, it } from "vitest";
import { runLookups, type LatLng, type MapService } from "@/modules/basics/application";
import type { Place } from "@/modules/basics/domain";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import { PlaceIdSchema, type Instant, type LocalDate } from "@/modules/shared/domain";
import { FakePlaceRepository, USER_ID } from "./fakes";

const id = (n: number) => PlaceIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const [homeId, libraryId, farId] = [id(1), id(2), id(3)];
const HOME_AT: LatLng = { lat: 40.75, lng: -73.98 };

function place(pid: Place["id"], name: string, over: Partial<Place> = {}): Place {
  return {
    id: pid,
    name,
    key: name.toLowerCase(),
    isHome: false,
    address: null,
    lat: null,
    lng: null,
    geocoded: false,
    source: "seen",
    ...over,
  };
}
const item = (location: string, hour: number) =>
  ({
    kind: "event",
    location,
    busy: true,
    timing: {
      kind: "timed",
      start: `2026-03-02T${hour}:00:00.000Z` as Instant,
      end: `2026-03-02T${hour + 1}:00:00.000Z` as Instant,
    },
  }) as CalendarItem;
const days = (...timed: CalendarItem[]): CalendarDay[] => [
  { date: "2026-03-02" as LocalDate, allDay: [], timed, due: [] },
];

function setup(places: Place[], over: Partial<MapService> = {}) {
  const repo = new FakePlaceRepository();
  repo.places = places;
  const geocodes: Array<{ text: string; near: LatLng | null }> = [];
  const asked: Array<{ from: LatLng; to: LatLng }> = [];
  const logs: Array<[string, unknown]> = [];
  const maps: MapService = {
    geocode: async (text, near) => {
      geocodes.push({ text, near });
      return text === "far"
        ? { lat: 41.1, lng: -73.98 }
        : near
          ? { lat: 40.751, lng: -73.981 }
          : HOME_AT;
    },
    walkingMinutes: async (pairs) => {
      asked.push(...pairs);
      return pairs.map(() => 7);
    },
    ...over,
  };
  const deps = { places: repo, maps, warn: (e: string, f: unknown) => void logs.push([e, f]) };
  return { repo, geocodes, asked, logs, deps };
}

const home = (over: Partial<Place> = {}) =>
  place(homeId, "Home", { isHome: true, address: "1 Example Plaza", ...over });

describe("runLookups", () => {
  it("does nothing without Home", async () => {
    const s = setup([place(libraryId, "Library")]);
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes).toEqual([]);
    expect(s.repo.coords).toEqual([]);
  });

  it("geocodes Home first (by address, no focus), then the place near Home, and stores minutes", async () => {
    const s = setup([home(), place(libraryId, "Library")]);
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes).toEqual([
      { text: "1 Example Plaza", near: null },
      { text: "Library", near: HOME_AT },
    ]);
    expect(s.repo.stored).toEqual([{ a: homeId, b: libraryId, minutes: 7, source: "maps" }]);
  });

  it("skips geocoding Home when it already has coordinates", async () => {
    const s = setup([home({ lat: 40.75, lng: -73.98 }), place(libraryId, "Library")]);
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes.map((g) => g.text)).toEqual(["Library"]);
  });

  it("does not store a result 40 km from Home, and fetches no walk for it", async () => {
    const s = setup([home(), place(farId, "far")]);
    await runLookups(USER_ID, days(item("far", 9)), s.deps);
    expect(s.repo.coords.map((c) => c[0])).toEqual([homeId]);
    expect(s.asked).toEqual([]);
  });

  it("does not fetch a pair that already has a row", async () => {
    const s = setup([home(), place(libraryId, "Library")]);
    s.repo.walkRows = [{ a: homeId, b: libraryId, minutes: 4, source: "you" }];
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.asked).toEqual([]);
    expect(s.repo.stored).toEqual([]);
  });

  it("stores nothing for an unknown (null) minute", async () => {
    const s = setup([home(), place(libraryId, "Library")], {
      walkingMinutes: async (p) => p.map(() => null),
    });
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.repo.stored).toEqual([]);
  });

  it("logs only a code when the service throws, never the text or the key", async () => {
    const s = setup([home(), place(libraryId, "Library")], {
      geocode: async () => {
        throw new Error("boom 1 Example Plaza Library key-123");
      },
    });
    await expect(runLookups(USER_ID, days(item("Library", 9)), s.deps)).resolves.toBeUndefined();
    expect(s.logs).toEqual([["places.lookup_failed", { code: "unexpected" }]]);
    expect(JSON.stringify(s.logs)).not.toMatch(/Example|Library|key-123/);
  });

  it("asks about at most 25 places per run", async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      place(
        PlaceIdSchema.parse(`00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`),
        `P${i}`,
        {
          lat: 40.75 + i / 1000,
          lng: -73.98,
        },
      ),
    );
    const s = setup([home({ lat: 40.75, lng: -73.98 }), ...many]);
    await runLookups(USER_ID, days(...many.map((p, i) => item(p.name, i))), s.deps);
    expect(s.asked.length).toBeGreaterThan(20);
    expect(s.asked.length).toBeLessThan(30);
    const spots = new Set(s.asked.flatMap((p) => [p.from, p.to]).map((p) => `${p.lat},${p.lng}`));
    expect(spots.size).toBeLessThanOrEqual(25);
  });

  it("marks a rejected place, and does not geocode it on the second run", async () => {
    const s = setup([home({ lat: 40.75, lng: -73.98 }), place(farId, "far")]);
    await runLookups(USER_ID, days(item("far", 9)), s.deps);
    expect(s.repo.marked).toEqual([farId]);
    s.repo.places = s.repo.places.map((p) => (p.id === farId ? { ...p, geocoded: true } : p));
    await runLookups(USER_ID, days(item("far", 9)), s.deps);
    expect(s.geocodes.map((g) => g.text)).toEqual(["far"]);
  });

  it("does not geocode a place that is not on the loaded days", async () => {
    const s = setup([home(), place(libraryId, "Library"), place(farId, "Gym")]);
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes.map((g) => g.text)).toEqual(["1 Example Plaza", "Library"]);
  });

  it("looks Home up again once the repository clears its mark (address change)", async () => {
    const s = setup([home({ geocoded: true }), place(libraryId, "Library")]);
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes).toEqual([]);
    s.repo.places = [home(), place(libraryId, "Library")];
    await runLookups(USER_ID, days(item("Library", 9)), s.deps);
    expect(s.geocodes[0]).toEqual({ text: "1 Example Plaza", near: null });
  });

  it("geocodes at most 10 places per run", async () => {
    const many = Array.from({ length: 15 }, (_, i) =>
      place(
        PlaceIdSchema.parse(`00000000-0000-4000-8000-0000000002${String(i).padStart(2, "0")}`),
        `Q${i}`,
      ),
    );
    const s = setup([home({ lat: 40.75, lng: -73.98 }), ...many]);
    await runLookups(USER_ID, days(...many.map((p, i) => item(p.name, i))), s.deps);
    expect(s.geocodes).toHaveLength(10);
  });
});
