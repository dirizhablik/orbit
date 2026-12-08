import type { CalendarDay, CalendarItem, EventPatch } from "@/modules/events/domain";
import { localMidnightInstant, rangesOverlap, type TimeZoneId } from "@/modules/shared/domain";
import { addDays } from "@/modules/events/domain";

/** Saves still in flight (or failed), shown over the server's days so nothing flickers back. */
export interface Pending {
  updated: Map<string, CalendarItem>;
  deleted: Set<string>;
  created: CalendarItem[];
}

/** The item as it will be once `patch` is saved. */
export function withPatch(item: CalendarItem, patch: EventPatch): CalendarItem {
  const next = { ...item };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) Object.assign(next, { [key]: value });
  }
  return next;
}

export function applyPending(
  days: readonly CalendarDay[],
  pending: Pending,
  zone: TimeZoneId,
): CalendarDay[] {
  const { updated, deleted, created } = pending;
  if (updated.size === 0 && deleted.size === 0 && created.length === 0)
    return days as CalendarDay[];
  const gone = (item: CalendarItem) => updated.has(item.key) || deleted.has(item.key);
  const added = [...updated.values(), ...created].filter((item) => !deleted.has(item.key));

  return days.map((day) => {
    const range = {
      start: localMidnightInstant(day.date, zone),
      end: localMidnightInstant(addDays(day.date, 1), zone),
    };
    const next = {
      ...day,
      allDay: day.allDay.filter((item) => !gone(item)),
      timed: day.timed.filter((item) => !gone(item)),
    };
    for (const item of added) {
      const t = item.timing;
      if (t.kind === "due") continue;
      const itemRange =
        t.kind === "timed"
          ? t
          : {
              start: localMidnightInstant(t.startDate, zone),
              end: localMidnightInstant(t.endDate, zone),
            };
      if (rangesOverlap(itemRange, range))
        (t.kind === "timed" ? next.timed : next.allDay).push(item);
    }
    next.timed.sort((a, b) => Date.parse(startOf(a)) - Date.parse(startOf(b)));
    return next;
  });
}

const startOf = (item: CalendarItem) => (item.timing.kind === "timed" ? item.timing.start : "");
