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
// Segment keys that mean "no place" ("n/a" reads "n a" once split into words).
const NO_PLACE = new Set(["tbd", "tba", "n a", "none"]);
const ROOM_RE = /\b(?:room|rm)\.?\s*\d+[a-z]?\b|#\s*\d+[a-z]?/g;
const NUMBER_RE = /^\d+[a-z]?$/;
const SHORT_NUMBER_RE = /^\d{1,2}[a-z]?$/;
// A number after one of these names the place ("Science Building 4"), unless it reads as a room.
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
  // After a generic word a number names the place: always when that word stands alone ("Studio
  // 54"), else up to two digits, since "Richards Hall 310" is a room.
  const names = (t: string, i: number) =>
    GENERIC.has(tokens[i - 1] ?? "") && (words.length === 1 || SHORT_NUMBER_RE.test(t));
  // A leading number is a street address; any other number is a room.
  return tokens.filter((t, i) => i === 0 || !NUMBER_RE.test(t) || names(t, i)).join(" ");
}

/** "Richards Hall, Room 210" -> "richards hall". Null when there is no real place. */
export function placeKey(location: string | null): string | null {
  if (location === null || isOnlineLocation(location)) return null;
  for (const segment of location.split(",")) {
    const key = segmentKey(segment);
    // Only a room-only segment ("Room 310, Richards Hall") passes to the next; "TBD, Boston" is none.
    if (key !== "") return NO_PLACE.has(key) ? null : key;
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
