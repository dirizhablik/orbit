import type { CalendarDay, CalendarItem, Scope } from "@/modules/events/domain";
import { rangesOverlap, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import type { Timed } from "./drag-geometry";
import { formatClock, type TimeFormat } from "./format";

/** The first other busy timed event on the loaded `days` that `timing` overlaps (half-open). */
export function firstOverlap(
  key: string,
  timing: Timed,
  days: readonly CalendarDay[],
): CalendarItem | null {
  return (
    days
      .flatMap((day) => day.timed)
      .find(
        (i) =>
          i.key !== key &&
          i.kind === "event" &&
          i.busy &&
          i.timing.kind === "timed" &&
          rangesOverlap(i.timing, timing),
      ) ?? null
  );
}

/** The toast after a drop. `newDay` is set when a move lands on another date. */
export function dropText(
  drop: {
    kind: "move" | "resize";
    title: string;
    timing: Timed;
    newDay: LocalDate | null;
    overlap: CalendarItem | null;
  },
  zone: TimeZoneId,
  timeFormat: TimeFormat,
  scope: Scope = "this",
): string {
  const { kind, title, timing, newDay, overlap } = drop;
  const note = overlap ? `. It overlaps ${overlap.title || "(No title)"}.` : "";
  const events = title ? `${title} events` : "events";
  if (kind === "resize") {
    const end = formatClock(timing.end, zone, timeFormat);
    const who = {
      this: title ? `${title} now ends` : "It now ends",
      following: `This and following ${events} now end`,
      all: `All ${events} now end`,
    }[scope];
    return `${who} at ${end}${note}`;
  }
  const day = newDay
    ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(
        Date.parse(newDay),
      ) + " "
    : "";
  const what = {
    this: title || "it",
    following: `this and following ${events}`,
    all: `all ${events}`,
  }[scope];
  return `Moved ${what} to ${day}${formatClock(timing.start, zone, timeFormat)}${note}`;
}
