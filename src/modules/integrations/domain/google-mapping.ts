import { z } from "zod";
import { EventTimingSchema } from "@/modules/events/domain/event";
import { TimeZoneIdSchema, type TimeZoneId } from "@/modules/shared/domain";
import type { SyncedEventDraft } from "./synced-items";

const GoogleTimeSchema = z.union([
  z.object({ dateTime: z.iso.datetime({ offset: true }), timeZone: z.string().optional() }),
  z.object({ date: z.iso.date() }),
]);

/** The Google Calendar Event fields Orbit reads; everything else is ignored. */
const GoogleEventSchema = z.object({
  id: z.string().min(1),
  iCalUID: z.string().optional(),
  etag: z.string().optional(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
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

export type GoogleEventMapping =
  | { kind: "upsert"; draft: SyncedEventDraft }
  | { kind: "cancel"; externalId: string }
  | { kind: "skip" };

/**
 * Maps one raw Google Event. Malformed events are skipped, not thrown, so one
 * odd event can't fail the whole calendar's sync.
 */
export function mapGoogleEvent(raw: unknown, calendarZone: TimeZoneId): GoogleEventMapping {
  const parsed = GoogleEventSchema.safeParse(raw);
  if (!parsed.success) return { kind: "skip" };
  const event = parsed.data;
  // Incremental syncs send cancelled stubs with only id and status.
  if (event.status === "cancelled") return { kind: "cancel", externalId: event.id };
  if (event.eventType !== undefined && SKIPPED_EVENT_TYPES.has(event.eventType)) {
    return { kind: "skip" };
  }

  const timing = EventTimingSchema.safeParse(toTiming(event.start, event.end, calendarZone));
  if (!timing.success) return { kind: "skip" };

  return {
    kind: "upsert",
    draft: {
      externalId: event.id,
      icalUid: event.iCalUID ?? null,
      etag: event.etag ?? null,
      timing: timing.data,
      title: (event.summary?.trim() || "Busy").slice(0, MAX_TITLE),
      notes: event.description ?? null,
      location: event.location ?? null,
      busy: event.transparency !== "transparent",
      cancelled: event.attendees?.find((a) => a.self)?.responseStatus === "declined",
    },
  };
}

type GoogleTime = z.infer<typeof GoogleTimeSchema>;

function toTiming(start: GoogleTime | undefined, end: GoogleTime | undefined, zone: TimeZoneId) {
  if (start && end && "date" in start && "date" in end) {
    return { kind: "all_day", startDate: start.date, endDate: end.date };
  }
  if (start && end && "dateTime" in start && "dateTime" in end) {
    const own = TimeZoneIdSchema.safeParse(start.timeZone);
    return {
      kind: "timed",
      start: new Date(start.dateTime).toISOString(),
      end: new Date(end.dateTime).toISOString(),
      timeZone: own.success ? own.data : zone,
    };
  }
  return null;
}
