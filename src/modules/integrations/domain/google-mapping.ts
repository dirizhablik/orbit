import { z } from "zod";
import { EventTimingSchema } from "@/modules/events/domain/event";
import { MeetingLinkSchema } from "@/modules/events/domain/edit";
import {
  canonicalInstant,
  LocalDateSchema,
  TimeZoneIdSchema,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { ImportedEventDraft } from "./synced-items";

const GoogleTimeSchema = z.union([
  z.object({ dateTime: z.iso.datetime({ offset: true }), timeZone: z.string().optional() }),
  z.object({ date: z.iso.date() }),
]);

/** The Google Calendar Event fields Orbit reads; everything else is ignored. */
const GoogleEventSchema = z.object({
  id: z.string().min(1),
  iCalUID: z.string().optional(),
  updated: z.iso.datetime({ offset: true }).optional(),
  recurrence: z.array(z.string()).optional(),
  recurringEventId: z.string().optional(),
  originalStartTime: GoogleTimeSchema.optional(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  hangoutLink: z.string().optional(),
  conferenceData: z
    .object({
      entryPoints: z
        .array(z.object({ entryPointType: z.string().optional(), uri: z.string().optional() }))
        .optional(),
    })
    .optional(),
  start: GoogleTimeSchema.optional(),
  end: GoogleTimeSchema.optional(),
  transparency: z.string().optional(),
  eventType: z.string().optional(),
  attendees: z
    .array(z.object({ self: z.boolean().optional(), responseStatus: z.string().optional() }))
    .optional(),
});

const SKIPPED_EVENT_TYPES = new Set(["workingLocation", "birthday"]);
const MAX_TITLE = 500; // events.title check constraint
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type GoogleItem =
  | { kind: "one_off"; externalId: string; icalUid: string | null; draft: ImportedEventDraft }
  | {
      kind: "series";
      externalId: string;
      icalUid: string | null;
      draft: ImportedEventDraft;
      recurrence: string[];
    }
  | {
      kind: "occurrence";
      externalId: string;
      seriesExternalId: string;
      originalStart: Instant | LocalDate;
      updated: Instant | null;
      draft: ImportedEventDraft | null; // null = cancelled
    }
  | { kind: "declined"; externalId: string }
  | { kind: "cancelled"; externalId: string }
  | { kind: "skip" };

/**
 * Maps one raw Google Event. Malformed events are skipped, not thrown, so one
 * odd event can't fail the whole calendar's sync.
 */
export function mapGoogleItem(raw: unknown, calendarZone: TimeZoneId): GoogleItem {
  const parsed = GoogleEventSchema.safeParse(raw);
  if (!parsed.success) return { kind: "skip" };
  try {
    return mapEvent(parsed.data, calendarZone);
  } catch {
    return { kind: "skip" }; // e.g. a time past year 9999, which no Instant can hold
  }
}

function mapEvent(event: GoogleEvent, calendarZone: TimeZoneId): GoogleItem {
  const externalId = event.id;
  const seriesExternalId = event.recurringEventId;
  const declined = event.attendees?.find((a) => a.self)?.responseStatus === "declined";
  // A declined occurrence is a cancelled one, so the series stops showing it.
  const cancelled = event.status === "cancelled" || (declined && seriesExternalId !== undefined);
  // Incremental syncs send cancelled stubs with only id and status.
  if (cancelled && seriesExternalId === undefined) return { kind: "cancelled", externalId };
  if (event.eventType !== undefined && SKIPPED_EVENT_TYPES.has(event.eventType)) {
    return { kind: "skip" };
  }
  if (declined && seriesExternalId === undefined) return { kind: "declined", externalId };

  if (seriesExternalId !== undefined) {
    const original = event.originalStartTime;
    if (!original) return cancelled ? { kind: "cancelled", externalId } : { kind: "skip" };
    const originalStart =
      "date" in original
        ? LocalDateSchema.parse(original.date)
        : canonicalInstant(original.dateTime);
    const updated = event.updated ? canonicalInstant(event.updated) : null;
    const draft = cancelled ? null : toDraft(event, calendarZone);
    if (!cancelled && !draft) return { kind: "skip" };
    return { kind: "occurrence", externalId, seriesExternalId, originalStart, updated, draft };
  }

  const draft = toDraft(event, calendarZone);
  if (!draft) return { kind: "skip" };
  const icalUid = event.iCalUID ?? null;
  return event.recurrence
    ? { kind: "series", externalId, icalUid, draft, recurrence: event.recurrence }
    : { kind: "one_off", externalId, icalUid, draft };
}

type GoogleEvent = z.infer<typeof GoogleEventSchema>;

function toDraft(event: GoogleEvent, zone: TimeZoneId): ImportedEventDraft | null {
  const timing = EventTimingSchema.safeParse(toTiming(event.start, event.end, zone));
  if (!timing.success) return null;
  return {
    timing: timing.data,
    title: (event.summary?.trim() || "Busy").slice(0, MAX_TITLE),
    notes: event.description ?? null,
    location: event.location ?? null,
    meetingLink: meetingLinkOf(event),
    busy: event.transparency !== "transparent",
  };
}

/** The first Google candidate that is a safe http(s) link; anything else is dropped. */
function meetingLinkOf(event: GoogleEvent): string | null {
  const video = event.conferenceData?.entryPoints?.filter((e) => e.entryPointType === "video");
  for (const candidate of [event.hangoutLink, ...(video ?? []).map((e) => e.uri)]) {
    const parsed = MeetingLinkSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return null;
}

type GoogleTime = z.infer<typeof GoogleTimeSchema>;

/** Orbit needs end > start: a zero-length (or backwards) end becomes one hour or one day, as for Canvas. */
function toTiming(start: GoogleTime | undefined, end: GoogleTime | undefined, zone: TimeZoneId) {
  if (start && end && "date" in start && "date" in end) {
    const endDate = end.date > start.date ? end.date : shift(start.date, DAY_MS).slice(0, 10);
    return { kind: "all_day", startDate: start.date, endDate };
  }
  if (start && end && "dateTime" in start && "dateTime" in end) {
    const own = TimeZoneIdSchema.safeParse(start.timeZone);
    const startAt = canonicalInstant(start.dateTime);
    const endAt = canonicalInstant(end.dateTime);
    return {
      kind: "timed",
      start: startAt,
      end: endAt > startAt ? endAt : canonicalInstant(Date.parse(startAt) + HOUR_MS),
      timeZone: own.success ? own.data : zone,
    };
  }
  return null;
}

const shift = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();
