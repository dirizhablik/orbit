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
  source: "seen" | "you";
};

const URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const ONLINE_WORDS_RE = /\b(zoom|meet|teams|online)\b/i;
const NO_PLACE = new Set(["", "tbd", "tba"]);
// "room 310", "rm 4b", "#4", or a bare "310" / "2F".
const ROOM_RE = /\b(?:room|rm)\.?\s*\d+[a-z]?\b|#\s*\d+[a-z]?|\b\d+[a-z]?\b/gi;

/** Empty, a URL, or one of the online words. A meeting link alone is not online. */
export function isOnlineLocation(location: string | null): boolean {
  const text = (location ?? "").trim();
  return text === "" || URL_RE.test(text) || ONLINE_WORDS_RE.test(text);
}

/** "Richards Hall, Room 210" -> "richards hall". Null when there is no real place. */
export function placeKey(location: string | null): string | null {
  if (location === null || isOnlineLocation(location)) return null;
  const key = (location.toLowerCase().split(",")[0] ?? "")
    .replace(ROOM_RE, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return NO_PLACE.has(key) ? null : key;
}

export function placeOf(
  item: Pick<CalendarItem, "location">,
  places: readonly Place[],
): Place | null {
  const key = placeKey(item.location);
  return key === null ? null : (places.find((p) => p.key === key) ?? null);
}
