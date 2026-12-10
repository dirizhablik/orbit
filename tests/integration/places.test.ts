import { afterEach, describe, expect, it } from "vitest";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import {
  getPlaces,
  notePlaces,
  renamePlace,
  setHome,
  setWalkMinutes,
} from "@/modules/basics/application";
import type { CalendarDay, CalendarItem } from "@/modules/events/domain/calendar";
import type { LocalDate, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});

async function setup(label: string) {
  const user = await createTestUser(label);
  created.push(user.id);
  return {
    userId: user.id as UserId,
    actor: { kind: "user" as const, userId: user.id as UserId },
    deps: { places: new SupabasePlaceRepository(user.client) },
  };
}

const at = (h: number) => `2026-03-02T${String(h).padStart(2, "0")}:00:00.000Z`;
const item = (location: string | null, h: number, over: Partial<CalendarItem> = {}) =>
  ({
    kind: "event",
    location,
    busy: true,
    timing: { kind: "timed", start: at(h), end: at(h + 1) },
    ...over,
  }) as CalendarItem;
const day = (...timed: CalendarItem[]): CalendarDay => ({
  date: "2026-03-02" as LocalDate,
  allDay: [item("All Day Hall", 0, { timing: { kind: "all_day" } as never })],
  timed,
  due: [],
});

describe("notePlaces", () => {
  it("remembers each distinct place once, named by its first location text", async () => {
    const a = await setup("pl-a");
    const days = [
      day(
        item("Richards Hall, Room 210", 9),
        item("Richards Hall 310", 10),
        item("Room 310, Snell Library", 11),
        item("TBD", 12),
        item("https://zoom.us/j/1", 13),
        item("Gym", 14, { busy: false }),
      ),
    ];
    await notePlaces(a.userId, days, a.deps);
    await notePlaces(a.userId, days, a.deps);
    const { places } = await getPlaces(a.actor, a.deps);
    expect(places.map((p) => [p.key, p.name, p.source]).sort()).toEqual([
      ["richards hall", "Richards Hall", "seen"],
      ["snell library", "Snell Library", "seen"],
    ]);
  });

  it("keeps the first name when a later spelling has the same key", async () => {
    const a = await setup("pl-b");
    await notePlaces(a.userId, [day(item("Richards Hall, Room 310", 9))], a.deps);
    await notePlaces(a.userId, [day(item("RICHARDS HALL, 360 Huntington", 9))], a.deps);
    const { places } = await getPlaces(a.actor, a.deps);
    expect(places.map((p) => p.name)).toEqual(["Richards Hall"]);
  });
});

describe("home", () => {
  it("is one place however often it is set", async () => {
    const a = await setup("pl-c");
    await a.deps.places.setHome(a.userId, { name: "Home", address: null });
    await a.deps.places.setHome(a.userId, { name: "My Apartment", address: "1 Main St" });
    const homes = (await a.deps.places.list(a.userId)).filter((p) => p.isHome);
    expect(homes).toHaveLength(1);
    expect(homes[0]).toMatchObject({ name: "My Apartment", address: "1 Main St", source: "you" });
  });

  it("promotes an already-seen place and demotes the old home", async () => {
    const a = await setup("pl-d");
    await a.deps.places.setHome(a.userId, { name: "Home", address: null });
    await notePlaces(a.userId, [day(item("Dojang", 9))], a.deps);
    await a.deps.places.setHome(a.userId, { name: "Dojang", address: null });
    const list = await a.deps.places.list(a.userId);
    expect(list.filter((p) => p.isHome).map((p) => p.key)).toEqual(["dojang"]);
    expect(list).toHaveLength(2);
  });
});

describe("geocoded mark", () => {
  it("is set by a lookup, kept when Home is set again unchanged, and cleared when its address changes", async () => {
    const a = await setup("pl-geo");
    await a.deps.places.setHome(a.userId, { name: "Home", address: "1 Main St" });
    await notePlaces(a.userId, [day(item("Dojang", 9))], a.deps);
    const [home, dojang] = [
      (await a.deps.places.list(a.userId)).find((p) => p.isHome)!,
      (await a.deps.places.list(a.userId)).find((p) => !p.isHome)!,
    ];
    expect(home.geocoded).toBe(false);
    await a.deps.places.setCoordinates(a.userId, home.id, 40.75, -73.98);
    await a.deps.places.markGeocoded(a.userId, dojang.id);
    const marked = await a.deps.places.list(a.userId);
    expect(marked.map((p) => p.geocoded)).toEqual([true, true]);
    await a.deps.places.setHome(a.userId, { name: "Home", address: "1 Main St" });
    expect((await a.deps.places.list(a.userId)).find((p) => p.isHome)).toMatchObject({
      geocoded: true,
      lat: 40.75,
    });
    await a.deps.places.setHome(a.userId, { name: "Home", address: "2 Side St" });
    expect((await a.deps.places.list(a.userId)).find((p) => p.isHome)).toMatchObject({
      geocoded: false,
      lat: null,
    });
  });
});

describe("renaming a place", () => {
  it("clears its coordinates and geocoded mark, so the new name is looked up again", async () => {
    const a = await setup("pl-ren");
    await notePlaces(a.userId, [day(item("Dojang", 9))], a.deps);
    const [dojang] = await a.deps.places.list(a.userId);
    await a.deps.places.setCoordinates(a.userId, dojang!.id, 40.75, -73.98);
    expect((await a.deps.places.list(a.userId))[0]).toMatchObject({ geocoded: true, lat: 40.75 });
    await a.deps.places.rename(a.userId, dojang!.id, "Taekwondo Dojang");
    expect((await a.deps.places.list(a.userId))[0]).toMatchObject({
      name: "Taekwondo Dojang",
      geocoded: false,
      lat: null,
      lng: null,
    });
  });
});

describe("walks", () => {
  it("stores ordered ids whichever order it is given, one row per pair", async () => {
    const a = await setup("pl-e");
    await notePlaces(a.userId, [day(item("Alpha", 9), item("Beta", 10))], a.deps);
    const [p, q] = await a.deps.places.list(a.userId);
    await a.deps.places.setWalk(a.userId, q!.id, p!.id, 7, "maps");
    await a.deps.places.setWalk(a.userId, p!.id, q!.id, 5, "you");
    const rows = await a.deps.places.walks(a.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.a < rows[0]!.b).toBe(true);
    expect(rows[0]).toMatchObject({ minutes: 5, source: "you" });
  });
});

describe("walks from a map service", () => {
  it("never overwrite the student's own minutes", async () => {
    const a = await setup("pl-h");
    await notePlaces(a.userId, [day(item("Alpha", 9), item("Beta", 10))], a.deps);
    const [p, q] = await a.deps.places.list(a.userId);
    await a.deps.places.setWalk(a.userId, p!.id, q!.id, 5, "you");
    await a.deps.places.setWalk(a.userId, p!.id, q!.id, 9, "maps");
    expect((await a.deps.places.walks(a.userId))[0]).toMatchObject({ minutes: 5, source: "you" });
  });
});

describe("long locations", () => {
  it("are skipped instead of failing the write", async () => {
    const a = await setup("pl-i");
    await notePlaces(a.userId, [day(item("x".repeat(250), 9), item("Alpha", 10))], a.deps);
    expect((await a.deps.places.list(a.userId)).map((p) => p.key)).toEqual(["alpha"]);
  });
});

describe("ownership", () => {
  it("never lists another user's places", async () => {
    const a = await setup("pl-f");
    const b = await setup("pl-g");
    await notePlaces(a.userId, [day(item("Alpha", 9))], a.deps);
    expect((await getPlaces(b.actor, b.deps)).places).toEqual([]);
  });
});

describe("place use cases", () => {
  it("refuse another user's places with not_found, before any write", async () => {
    const a = await setup("pl-j");
    const b = await setup("pl-k");
    await notePlaces(a.userId, [day(item("Alpha", 9), item("Beta", 10))], a.deps);
    const [p, q] = await a.deps.places.list(a.userId);
    await expect(
      setWalkMinutes(b.actor, { a: p!.id, b: q!.id, minutes: 9 }, b.deps),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(renamePlace(b.actor, { id: p!.id, name: "X" }, b.deps)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(await a.deps.places.walks(a.userId)).toEqual([]);
    expect((await a.deps.places.list(a.userId)).map((x) => x.name).sort()).toEqual([
      "Alpha",
      "Beta",
    ]);
  });

  it("stores the student's minutes as yours, and trims and bounds input", async () => {
    const a = await setup("pl-l");
    await notePlaces(a.userId, [day(item("Alpha", 9), item("Beta", 10))], a.deps);
    const [p, q] = await a.deps.places.list(a.userId);
    await setWalkMinutes(a.actor, { a: q!.id, b: p!.id, minutes: 9 }, a.deps);
    expect((await a.deps.places.walks(a.userId))[0]).toMatchObject({ minutes: 9, source: "you" });
    for (const minutes of [0, 181, 1.5])
      await expect(
        setWalkMinutes(a.actor, { a: p!.id, b: q!.id, minutes }, a.deps),
      ).rejects.toMatchObject({ code: "validation_failed" });
    await setHome(a.actor, { name: "  Flat ", address: " 1 Main St " }, a.deps);
    expect((await a.deps.places.list(a.userId)).find((x) => x.isHome)).toMatchObject({
      name: "Flat",
      address: "1 Main St",
    });
    await expect(
      setHome(a.actor, { name: "  ", address: "1 Main St" }, a.deps),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("sets Home from a name alone: a blank or missing address is stored as none", async () => {
    const a = await setup("pl-m");
    await setHome(a.actor, { name: "Dorm", address: "  " }, a.deps);
    expect((await a.deps.places.list(a.userId)).find((x) => x.isHome)).toMatchObject({
      name: "Dorm",
      address: null,
    });
    await setHome(a.actor, { name: "Flat" }, a.deps);
    expect((await a.deps.places.list(a.userId)).find((x) => x.isHome)).toMatchObject({
      name: "Flat",
      address: null,
    });
  });
});
