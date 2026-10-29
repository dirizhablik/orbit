import { z } from "zod";
import {
  CalendarConnectionIdSchema,
  CommitmentIdSchema,
  EventIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  NotesSchema,
  OwnedEntityFields,
  TimeZoneIdSchema,
  TitleSchema,
  localMidnightInstant,
  type InstantRange,
  type TimeZoneId,
} from "@/modules/shared/domain";

/**
 * Event timing preserves the distinction calendars care about
 * (see docs/adr/0004-time-and-calendar-semantics.md):
 * - `timed`: absolute instants plus the zone the event was authored in, so
 *   recurrences expand on wall-clock time across DST changes.
 * - `all_day`: local dates with an exclusive end, never converted to instants
 *   at rest. "All day on 3 March" is the same date in every zone.
 */
export const EventTimingSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("timed"),
      start: InstantSchema,
      end: InstantSchema,
      timeZone: TimeZoneIdSchema,
    })
    .refine((t) => Date.parse(t.start) < Date.parse(t.end), {
      message: "Event end must be after start",
      path: ["end"],
    }),
  z
    .object({
      kind: z.literal("all_day"),
      startDate: LocalDateSchema,
      /** Exclusive, matching RFC 5545 and Google Calendar. */
      endDate: LocalDateSchema,
    })
    .refine((t) => t.startDate < t.endDate, {
      message: "All-day end date is exclusive and must be after the start date",
      path: ["endDate"],
    }),
]);
export type EventTiming = z.infer<typeof EventTimingSchema>;

/**
 * RFC 5545 recurrence lines (RRULE / EXDATE / RDATE), stored verbatim as
 * providers deliver them. Expansion is an infrastructure concern and must be
 * done in `EventTiming.timeZone`, not UTC.
 */
export const RecurrenceSchema = z.object({
  lines: z
    .array(
      z
        .string()
        .max(2000)
        .regex(/^(RRULE|EXRULE|RDATE|EXDATE)[:;]/, "Must be an RFC 5545 recurrence line"),
    )
    .min(1)
    .max(50),
});
export type Recurrence = z.infer<typeof RecurrenceSchema>;

/** Where an event came from. External events are read-only mirrors in V1. */
export const EventSourceSchema = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("orbit") }),
  z.object({
    provider: z.literal("google"),
    connectionId: CalendarConnectionIdSchema,
    externalCalendarId: z.string().min(1).max(1024),
    externalEventId: z.string().min(1).max(1024),
    /** Provider version tag used for idempotent upserts during sync. */
    etag: z.string().max(256).nullable(),
  }),
]);
export type EventSource = z.infer<typeof EventSourceSchema>;

export const AvailabilitySchema = z.enum(["busy", "free", "tentative"]);
export type Availability = z.infer<typeof AvailabilitySchema>;

export const CalendarEventSchema = z.object({
  id: EventIdSchema,
  ...OwnedEntityFields,
  title: TitleSchema,
  description: NotesSchema.nullable(),
  location: z.string().max(1000).nullable(),
  timing: EventTimingSchema,
  recurrence: RecurrenceSchema.nullable(),
  /** For a modified occurrence of a recurring series: the series it overrides. */
  recurringEventId: EventIdSchema.nullable(),
  availability: AvailabilitySchema,
  status: z.enum(["confirmed", "tentative", "cancelled"]),
  source: EventSourceSchema,
  lifeAreaId: LifeAreaIdSchema.nullable(),
  commitmentId: CommitmentIdSchema.nullable(),
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

export function isExternalEvent(event: Pick<CalendarEvent, "source">): boolean {
  return event.source.provider !== "orbit";
}

/** Whether the event should block time when computing availability. */
export function blocksTime(event: Pick<CalendarEvent, "availability" | "status">): boolean {
  return event.status !== "cancelled" && event.availability !== "free";
}

/**
 * Resolves timed events to an instant range directly. All-day events need a
 * viewer zone: "all day 3 March" covers local midnight to midnight there.
 */
export function eventInstantRange(timing: EventTiming, viewerZone: TimeZoneId): InstantRange {
  if (timing.kind === "timed") return { start: timing.start, end: timing.end };
  return {
    start: localMidnightInstant(timing.startDate, viewerZone),
    end: localMidnightInstant(timing.endDate, viewerZone),
  };
}
