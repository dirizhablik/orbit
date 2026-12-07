import type { EventTiming } from "@/modules/events/domain/event";
import {
  InstantSchema,
  LocalDateSchema,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { SyncedEventDraft, SyncedTaskDraft } from "./synced-items";

type IcalTime = { date: LocalDate } | { at: Instant; timeZone: TimeZoneId };

/** One VEVENT from a Canvas calendar feed, as the infrastructure parser produces it. */
export interface CanvasIcalItem {
  uid: string;
  summary: string;
  description: string | null;
  url: string | null;
  start: IcalTime;
  end: IcalTime | null;
}

const MAX_TITLE = 500; // events.title / tasks.title check constraint
const HOUR_MS = 3_600_000;

/** Canvas assignments become tasks; every other feed item becomes an event. */
export function canvasItemToDraft(
  item: CanvasIcalItem,
  viewerZone: TimeZoneId,
): { kind: "task"; draft: SyncedTaskDraft } | { kind: "event"; draft: SyncedEventDraft } {
  const title = item.summary.slice(0, MAX_TITLE);
  if (item.uid.startsWith("event-assignment-")) {
    const due =
      "at" in item.start
        ? { kind: "instant" as const, at: item.start.at }
        : { kind: "date" as const, date: item.start.date, timeZone: viewerZone };
    return { kind: "task", draft: { externalId: item.uid, title, due } };
  }
  return {
    kind: "event",
    draft: {
      externalId: item.uid,
      icalUid: item.uid,
      etag: null,
      timing: toTiming(item.start, item.end),
      title,
      notes: item.description,
      location: null,
      busy: true,
      cancelled: false,
    },
  };
}

/**
 * RFC 5545 gives a missing end one day (dates) or zero length (date-times).
 * Orbit needs end > start, so a zero-length or missing timed end becomes one hour.
 */
function toTiming(start: IcalTime, end: IcalTime | null): EventTiming {
  if ("date" in start) {
    const endDate = end && "date" in end && end.date > start.date ? end.date : nextDate(start.date);
    return { kind: "all_day", startDate: start.date, endDate };
  }
  const endAt =
    end && "at" in end && Date.parse(end.at) > Date.parse(start.at)
      ? end.at
      : InstantSchema.parse(new Date(Date.parse(start.at) + HOUR_MS).toISOString());
  return { kind: "timed", start: start.at, end: endAt, timeZone: start.timeZone };
}

function nextDate(date: LocalDate): LocalDate {
  return LocalDateSchema.parse(new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10));
}
