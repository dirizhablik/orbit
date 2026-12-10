import type { CalendarDay } from "@/modules/events/domain/calendar";
import type { UserId } from "@/modules/shared/domain";
import { pairsInUse, type Place } from "../domain";
import type { LatLng, MapService, PlaceRepository } from "./ports";

type Deps = {
  places: PlaceRepository;
  maps: MapService;
  /** Gets a code only: never a title, a place or an address. */
  warn: (event: string, fields: { code: string }) => void;
};

const MAX_KM_FROM_HOME = 25;
// shortcut: one matrix request covers at most 25 places; pairs beyond that wait for the next page load.
const MAX_LOCATIONS = 25;

function km(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const coordsOf = (p: Place): LatLng | null =>
  p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null;

/**
 * Fills in coordinates and real walking minutes (source "maps") for the places on `days`.
 * Runs after the page is sent; never throws. No Home, nothing to do.
 */
export async function runLookups(userId: UserId, days: readonly CalendarDay[], deps: Deps) {
  try {
    const places = await deps.places.list(userId);
    const home = places.find((p) => p.isHome);
    if (!home) return;

    const coords = new Map<string, LatLng>();
    let homeAt = coordsOf(home);
    if (!homeAt) {
      homeAt = await deps.maps.geocode(home.address ?? home.name, null);
      if (!homeAt) return;
      await deps.places.setCoordinates(userId, home.id, homeAt.lat, homeAt.lng);
    }
    coords.set(home.id, homeAt);

    for (const p of places) {
      if (p.isHome) continue;
      let at = coordsOf(p);
      if (!at) {
        const found = await deps.maps.geocode(p.name, homeAt);
        if (!found || km(found, homeAt) > MAX_KM_FROM_HOME) continue;
        at = found;
        await deps.places.setCoordinates(userId, p.id, at.lat, at.lng);
      }
      coords.set(p.id, at);
    }

    const have = new Set((await deps.places.walks(userId)).map((w) => `${w.a}|${w.b}`));
    const used = new Set<string>();
    const todo: Array<{ a: string; b: string }> = [];
    for (const [a, b] of pairsInUse(days, places)) {
      if (have.has(`${a}|${b}`) || !coords.has(a) || !coords.has(b)) continue;
      const next = new Set(used).add(a).add(b);
      if (next.size > MAX_LOCATIONS) continue;
      next.forEach((id) => used.add(id));
      todo.push({ a, b });
    }
    if (todo.length === 0) return;

    const minutes = await deps.maps.walkingMinutes(
      todo.map((t) => ({ from: coords.get(t.a)!, to: coords.get(t.b)! })),
    );
    for (const [i, t] of todo.entries()) {
      const m = minutes[i];
      if (m !== null && m !== undefined)
        await deps.places.setWalk(userId, t.a as never, t.b as never, m, "maps");
    }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    deps.warn("places.lookup_failed", { code: typeof code === "string" ? code : "unexpected" });
  }
}
