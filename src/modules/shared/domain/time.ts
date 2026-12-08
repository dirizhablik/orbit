import { z } from "zod";

/**
 * Time primitives. See docs/adr/0004-time-and-calendar-semantics.md.
 *
 * - `Instant`: an absolute point in time, ISO 8601 in UTC (`...Z`). Stored as timestamptz.
 * - `LocalDate`: a calendar date with no time or zone (`YYYY-MM-DD`). Used for all-day items.
 * - `LocalTime`: wall-clock time of day (`HH:MM`). Interpreted in an explicit IANA zone.
 * - `TimeZoneId`: an IANA zone name such as `America/New_York`. Never a fixed offset.
 */

export const InstantSchema = z.iso.datetime({ offset: false }).brand<"Instant">();
export type Instant = z.infer<typeof InstantSchema>;

export const LocalDateSchema = z.iso.date().brand<"LocalDate">();
export type LocalDate = z.infer<typeof LocalDateSchema>;

export const LocalTimeSchema = z.iso.time({ precision: -1 }).brand<"LocalTime">();
export type LocalTime = z.infer<typeof LocalTimeSchema>;

/**
 * The one string form of an Instant: UTC, whole seconds end in `Z`, non-zero milliseconds kept.
 * Takes an ISO string (any offset, as Postgres or Google return) or epoch ms.
 */
export function canonicalInstant(value: string | number): Instant {
  return InstantSchema.parse(new Date(value).toISOString().replace(".000Z", "Z"));
}

/**
 * Canonical IANA name for `value`, or null when it is not a named region zone.
 * Fixed offsets (`+05:00`, `Etc/GMT+5`) are rejected because they do not
 * follow DST; casing and aliases are normalized so zones compare by string.
 */
export function canonicalTimeZone(value: string): string | null {
  if (value.length === 0 || /^[+-]/.test(value) || /^Etc\/GMT[+-]/i.test(value)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function isValidTimeZone(value: string): boolean {
  return canonicalTimeZone(value) !== null;
}

export const TimeZoneIdSchema = z
  .string()
  .transform((value, ctx) => {
    const canonical = canonicalTimeZone(value);
    if (canonical === null) {
      ctx.addIssue({ code: "custom", message: "Must be an IANA region time zone, not an offset" });
      return z.NEVER;
    }
    return canonical;
  })
  .brand<"TimeZoneId">();
export type TimeZoneId = z.infer<typeof TimeZoneIdSchema>;

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WeekdaySchema = z.number().int().min(1).max(7);
export type Weekday = z.infer<typeof WeekdaySchema>;

/** A set of weekdays: no duplicates, at most seven. */
export const WeekdaysSchema = z
  .array(WeekdaySchema)
  .max(7)
  .refine((days) => new Set(days).size === days.length, { message: "Weekdays must be unique" });

/** Non-negative whole minutes, used for effort estimates and durations. */
export const DurationMinutesSchema = z
  .number()
  .int()
  .min(0)
  .max(60 * 24 * 365);
export type DurationMinutes = z.infer<typeof DurationMinutesSchema>;

/**
 * The one "end after start" rule, reused by every schema with a time range
 * (events, protected time) so they all validate and report alike.
 */
export function endsAfterStart(range: { readonly start: string; readonly end: string }): boolean {
  return Date.parse(range.start) < Date.parse(range.end);
}
export const END_AFTER_START = { message: "End must be after start", path: ["end"] };

/** Half-open interval `[start, end)` between two instants. */
export const InstantRangeSchema = z
  .object({ start: InstantSchema, end: InstantSchema })
  .refine(endsAfterStart, END_AFTER_START);
export type InstantRange = z.infer<typeof InstantRangeSchema>;

/** Half-open interval `[startDate, endDate)` of whole local dates (endDate is exclusive). */
export const LocalDateRangeSchema = z
  .object({ startDate: LocalDateSchema, endDate: LocalDateSchema })
  .refine((r) => r.startDate < r.endDate, {
    message: "All-day end date is exclusive and must be after the start date",
    path: ["endDate"],
  });
export type LocalDateRange = z.infer<typeof LocalDateRangeSchema>;

/** Weekly wall-clock window such as "weekdays 09:00–17:00" in a given zone. */
export const WeeklyWindowSchema = z
  .object({
    weekdays: WeekdaysSchema.refine((days) => days.length > 0, "Pick at least one weekday"),
    startTime: LocalTimeSchema,
    endTime: LocalTimeSchema,
  })
  .refine((w) => w.startTime !== w.endTime, {
    message: "Window must have a non-zero length",
    path: ["endTime"],
  });
export type WeeklyWindow = z.infer<typeof WeeklyWindowSchema>;
