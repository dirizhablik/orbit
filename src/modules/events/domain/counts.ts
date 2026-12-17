import type { LifeArea } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import type { CalendarItem } from "./calendar";

/** The areas the user switched off ("Count toward my day"). */
export function offAreas(areas: readonly LifeArea[]): Set<LifeAreaId> {
  return new Set(areas.filter((a) => !a.counts).map((a) => a.id));
}

/**
 * Whether an item fills the user's day and Me: free events don't; a busy event counts unless every
 * area it has is off (no area counts); tasks (due items and their blocks) always count.
 */
export function countsTowardDay(
  item: Pick<CalendarItem, "kind" | "busy" | "lifeAreaId" | "alsoLifeAreaId"> &
    Partial<Pick<CalendarItem, "task">>,
  off: ReadonlySet<LifeAreaId>,
): boolean {
  if (item.kind === "due" || item.task) return true;
  if (!item.busy) return false;
  const areas = [item.lifeAreaId, item.alsoLifeAreaId].filter((id) => id !== null);
  return areas.length === 0 || areas.some((id) => !off.has(id));
}
