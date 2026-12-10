import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { PlaceId } from "@/modules/shared/domain";

export type Place = {
  id: PlaceId;
  name: string;
  key: string;
  isHome: boolean;
  address: string | null;
  lat: number | null;
  lng: number | null;
  /** A map lookup was tried (found or not); it is not tried again unless the address changes. */
  geocoded: boolean;
  source: "seen" | "you";
};

const URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const ONLINE_WORDS_RE = /\b(zoom|meet|teams|online)\b/i;
const NO_PLACE = new Set(["", "tbd", "tba"]);
const ROOM_RE = /\b(?:room|rm)\.?\s*\d+[a-z]?\b|#\s*\d+[a-z]?/g;
const NUMBER_RE = /^\d+[a-z]?$/;
// With one of these as the only word, the number names the place ("Building 4").
const GENERIC = new Set([
  "building",
  "bldg",
  "lab",
  "studio",
  "hall",
  "field",
  "court",
  "gym",
  "tower",
  "house",
]);

/** Empty, a URL, or one of the online words. A meeting link alone is not online. */
export function isOnlineLocation(location: string | null): boolean {
  const text = (location ?? "").trim();
  return text === "" || URL_RE.test(text) || ONLINE_WORDS_RE.test(text);
}

function segmentKey(segment: string): string {
  const tokens = segment
    .toLowerCase()
    .replace(ROOM_RE, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const words = tokens.filter((t) => !NUMBER_RE.test(t));
  if (words.length === 0) return ""; // a bare number is no place
  const keepNumbers = words.length === 1 && GENERIC.has(words[0]!);
  // A leading number is a street address; a trailing one is a room.
  return tokens.filter((t, i) => i === 0 || keepNumbers || !NUMBER_RE.test(t)).join(" ");
}

/** "Richards Hall, Room 210" -> "richards hall". Null when there is no real place. */
export function placeKey(location: string | null): string | null {
  if (location === null || isOnlineLocation(location)) return null;
  for (const segment of location.split(",")) {
    const key = segmentKey(segment);
    if (!NO_PLACE.has(key)) return key;
  }
  return null;
}

export function placeOf(
  item: Pick<CalendarItem, "location">,
  places: readonly Place[],
): Place | null {
  const key = placeKey(item.location);
  return key === null ? null : (places.find((p) => p.key === key) ?? null);
}
