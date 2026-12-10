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
    ["Building 4", "building 4"],
    ["Building 7", "building 7"],
    ["360 Huntington Ave, Boston", "360 huntington ave"],
    ["Room 310, Richards Hall", "richards hall"],
    ["Snell Library, 360 Huntington Ave, Boston, MA", "snell library"],
    ["ISEC 102", "isec"],
    ["West Village H 108", "west village h"],
    ["Curry Student Center Ballroom", "curry student center ballroom"],
    ["Marino Center", "marino center"],
    ["Studio 54", "studio 54"],
    ["Science Building 4", "science building 4"],
    ["Science Building 7", "science building 7"],
    ["Science Building 4, Room 210", "science building 4"],
    ["Hall 2", "hall 2"],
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
    "310",
    "Zoom Room 4",
    "n/a",
    "N/A",
    "none",
    "TBD, Boston",
    "n/a, Richards Hall",
    "None, Boston",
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
    geocoded: false,
    source: "seen",
  };

  it("finds a place by key", () => {
    expect(placeOf({ location: "Richards Hall 210" }, [richards])).toBe(richards);
    expect(placeOf({ location: "Elsewhere" }, [richards])).toBeNull();
    expect(placeOf({ location: null }, [richards])).toBeNull();
  });
});
