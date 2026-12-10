import type { CalendarDay } from "@/modules/events/domain/calendar";
import type { Instant, InstantRange, TimeZoneId } from "@/modules/shared/domain";
import type { BasicOverride } from "./override";
import type { Place } from "./place";
import { planBasics, type Basic } from "./plan-basics";
import type { Routine } from "./routine";
import type { PlaceWalk } from "./walk";

/** Everything `planBasics` needs besides the day itself; overrides cover the days asked for. */
export type BasicsContext = {
  routine: Routine;
  places: Place[];
  walks: PlaceWalk[];
  overrides: BasicOverride[];
};

export function basicsOfDay(
  day: CalendarDay,
  ctx: BasicsContext,
  zone: TimeZoneId,
  now: Instant,
): Basic[] {
  return planBasics({ date: day.date, zone, items: day.timed, ...ctx, now });
}

/** Placed, non-skipped meals and walks: what scheduling must not land on. */
export function basicsBusy(
  days: readonly CalendarDay[],
  ctx: BasicsContext,
  zone: TimeZoneId,
  now: Instant,
): InstantRange[] {
  return days
    .flatMap((day) => basicsOfDay(day, ctx, zone, now))
    .flatMap((b) =>
      b.kind === "walk" || (b.kind === "meal" && "start" in b && !b.skipped)
        ? [{ start: b.start, end: b.end }]
        : [],
    );
}
