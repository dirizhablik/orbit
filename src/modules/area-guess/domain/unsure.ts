import type { CalendarDay } from "@/modules/events/domain/calendar";
import type { LifeArea } from "@/modules/life-areas/domain/life-area";
import {
  localMidnightInstant,
  type EventId,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

/** The notice id "Not now" stores for the day, beside From Orbit's dismissals. */
export const WHICH_AREA_NOTICE = "which-area";

/** An event Orbit isn't sure about, asked on Today with its best guess (an "also" one too). */
export type UnsureRow = {
  eventId: EventId;
  title: string;
  guessAreaId: LifeAreaId;
  /** An exact example can bring back several; every other guess has at most one. */
  guessAlsoIds: readonly LifeAreaId[];
};

/**
 * Today's "Which area?" rows: unsure events in `days` starting on or after `from` (local midnight in
 * `zone`), a series once at its newest occurrence, newest first (the card shows 3 and counts the rest). An event guessed into an
 * archived (or no) area isn't asked, since that answer would be refused; an archived also guess is dropped.
 */
export function unsureRows(
  days: readonly CalendarDay[],
  areas: readonly LifeArea[],
  from: LocalDate,
  zone: TimeZoneId,
): UnsureRow[] {
  const active = new Set(areas.filter((a) => a.archivedAt === null).map((a) => a.id));
  const since = Date.parse(localMidnightInstant(from, zone));
  const newest = new Map<EventId, { at: number; row: UnsureRow }>();
  for (const item of days.flatMap((d) => [...d.allDay, ...d.timed])) {
    const { ref, timing, lifeAreaId, alsoLifeAreaIds } = item;
    if (item.areaGuess !== "unsure" || !ref || !lifeAreaId || !active.has(lifeAreaId)) continue;
    if (timing.kind === "due") continue;
    const at = Date.parse(
      timing.kind === "timed" ? timing.start : localMidnightInstant(timing.startDate, zone),
    );
    // The editor answers an occurrence on its series.
    const eventId = ref.kind === "event" ? ref.id : ref.seriesId;
    if (at < since || (newest.get(eventId)?.at ?? -Infinity) >= at) continue;
    const guessAlsoIds = alsoLifeAreaIds.filter((id) => active.has(id));
    newest.set(eventId, {
      at,
      row: { eventId, title: item.title, guessAreaId: lifeAreaId, guessAlsoIds },
    });
  }
  return [...newest.values()].sort((a, b) => b.at - a.at).map((v) => v.row);
}
