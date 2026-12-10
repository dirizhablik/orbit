import type { CalendarDay } from "@/modules/events/domain/calendar";
import { requireActor, type Actor } from "@/modules/shared/application";
import type { UserId } from "@/modules/shared/domain";
import { placeKey, type Place, type PlaceWalk } from "../domain";
import type { PlaceRepository } from "./ports";

type Deps = { places: PlaceRepository };

/** "Richards Hall, Room 210" -> "Richards Hall"; "Room 310, Richards Hall" -> "Richards Hall". */
function displayName(location: string, key: string): string {
  const segment = location.split(",").find((s) => placeKey(s) === key) ?? location;
  return segment.trim().slice(0, 200);
}

/** Remembers every place on the days' busy timed items. Idempotent; the first spelling wins. */
export async function notePlaces(
  userId: UserId,
  days: readonly CalendarDay[],
  deps: Deps,
): Promise<void> {
  const found = new Map<string, string>();
  for (const day of days) {
    for (const item of day.timed) {
      if (!item.busy || item.timing.kind !== "timed") continue;
      const key = placeKey(item.location);
      // The column holds 200 characters; a longer key is junk, and cutting it could merge two places.
      if (key !== null && key.length <= 200 && !found.has(key))
        found.set(key, displayName(item.location!, key));
    }
  }
  if (found.size === 0) return;
  const known = new Set((await deps.places.list(userId)).map((p) => p.key));
  const rows = [...found].filter(([key]) => !known.has(key)).map(([key, name]) => ({ key, name }));
  if (rows.length > 0) await deps.places.upsertSeen(userId, rows);
}

export async function getPlaces(
  actor: Actor | null,
  deps: Deps,
): Promise<{ places: Place[]; walks: PlaceWalk[] }> {
  const { userId } = requireActor(actor);
  const [places, walks] = await Promise.all([deps.places.list(userId), deps.places.walks(userId)]);
  return { places, walks };
}
