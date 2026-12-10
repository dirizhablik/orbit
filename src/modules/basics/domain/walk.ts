import { placeOf, type Place } from "./place";
import type { CalendarDay } from "@/modules/events/domain/calendar";
import type { PlaceId } from "@/modules/shared/domain";

/** Walking minutes between two places; `a < b` so each pair has one row. */
export type PlaceWalk = { a: PlaceId; b: PlaceId; minutes: number; source: "maps" | "you" };

export const ESTIMATED_WALK_MINUTES = 15;

/** The student's own number beats a map service's, which beats the estimate. */
export function walkBetween(
  a: PlaceId,
  b: PlaceId,
  walks: readonly PlaceWalk[],
): { minutes: number; source: PlaceWalk["source"] | "estimate" } {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const rows = walks.filter((w) => w.a === lo && w.b === hi);
  const row = rows.find((w) => w.source === "you") ?? rows.find((w) => w.source === "maps");
  return row
    ? { minutes: row.minutes, source: row.source }
    : { minutes: ESTIMATED_WALK_MINUTES, source: "estimate" };
}

/**
 * The place pairs a walk is drawn between: consecutive placed busy items each day, with Home
 * before the first and after the last when Home is set. Each pair once, ids ordered `a < b`.
 */
export function pairsInUse(
  days: readonly CalendarDay[],
  places: readonly Place[],
): Array<[PlaceId, PlaceId]> {
  const home = places.find((p) => p.isHome)?.id;
  const seen = new Map<string, [PlaceId, PlaceId]>();
  for (const day of days) {
    const stops = day.timed
      .filter((i) => i.busy && i.timing.kind === "timed")
      .map((i) => placeOf(i, places)?.id)
      .filter((id): id is PlaceId => id !== undefined);
    const route = home && stops.length > 0 ? [home, ...stops, home] : stops;
    for (let i = 1; i < route.length; i++) {
      const [x, y] = [route[i - 1]!, route[i]!];
      if (x === y) continue;
      const pair: [PlaceId, PlaceId] = x < y ? [x, y] : [y, x];
      seen.set(`${pair[0]}|${pair[1]}`, pair);
    }
  }
  return [...seen.values()];
}
