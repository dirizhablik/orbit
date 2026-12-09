import { describe, expect, it } from "vitest";
import { isOnlineLocation, placeKey, placeOf, type Place } from "@/modules/basics/domain";
import { PlaceIdSchema } from "@/modules/shared/domain";

describe("placeKey", () => {
  it.each([
    ["Richards Hall 310", "richards hall"],
    ["Richards Hall, Room 210", "richards hall"],
    ["Snell Library 2F", "snell library"],
    ["Dojang", "dojang"],
    ["  Studio  B. ", "studio b"],
  ])("%j -> %j", (input, key) => {
    expect(placeKey(input)).toBe(key);
  });

  it.each([
    "TBD",
    "tba",
    "-",
    "—",
    "",
    "https://zoom.us/j/1",
    "Zoom",
    "online",
    "Room 310",
    "#4",
    null,
  ])("%j -> null", (input) => {
    expect(placeKey(input)).toBeNull();
  });
});

describe("isOnlineLocation", () => {
  it("matches whole words only", () => {
    expect(isOnlineLocation("Microsoft Teams")).toBe(true);
    expect(isOnlineLocation("Meeting room 2")).toBe(false);
  });
});

describe("placeOf", () => {
  const richards: Place = {
    id: PlaceIdSchema.parse("00000000-0000-4000-8000-000000000001"),
    name: "Richards Hall",
    key: "richards hall",
    isHome: false,
    address: null,
    lat: null,
    lng: null,
    source: "seen",
  };

  it("finds a place by key", () => {
    expect(placeOf({ location: "Richards Hall 210" }, [richards])).toBe(richards);
    expect(placeOf({ location: "Elsewhere" }, [richards])).toBeNull();
    expect(placeOf({ location: null }, [richards])).toBeNull();
  });
});
