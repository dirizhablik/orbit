import { z } from "zod";
import {
  END_AFTER_START,
  endsAfterStart,
  InstantSchema,
  LocalDateSchema,
  TimeZoneIdSchema,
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
    .refine(endsAfterStart, END_AFTER_START),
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
