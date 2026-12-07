import {
  LocalDateSchema,
  localDateAt,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";

export const GOOGLE_WINDOW_BACK_DAYS = 56; // 8 weeks
export const GOOGLE_WINDOW_AHEAD_DAYS = 182; // 26 weeks

const DAY_MS = 86_400_000;

/**
 * Where a shown `[from, to)` leaves Google's sync window around `now`: the first synced day when
 * it starts earlier, the last synced day when it ends later; null on a side that is inside.
 */
export function syncWindowNotes(
  range: { from: LocalDate; to: LocalDate },
  now: Instant,
  zone: TimeZoneId,
): { before: LocalDate | null; after: LocalDate | null } {
  const nowMs = Date.parse(now);
  const first = LocalDateSchema.parse(localDateAt(nowMs - GOOGLE_WINDOW_BACK_DAYS * DAY_MS, zone));
  const last = LocalDateSchema.parse(localDateAt(nowMs + GOOGLE_WINDOW_AHEAD_DAYS * DAY_MS, zone));
  const lastShown = new Date(Date.parse(range.to) - DAY_MS).toISOString().slice(0, 10);
  return {
    before: range.from < first ? first : null,
    after: lastShown > last ? last : null,
  };
}
