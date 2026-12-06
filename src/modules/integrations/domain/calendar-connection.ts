import { z } from "zod";
import {
  CalendarConnectionIdSchema,
  CalendarSourceIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  TimeZoneIdSchema,
  UserIdSchema,
  type Instant,
} from "@/modules/shared/domain";

export const ProviderSchema = z.enum(["google", "canvas"]);
export type Provider = z.infer<typeof ProviderSchema>;

export const ConnectionStatusSchema = z.enum(["active", "needs_reauth", "error"]);
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

/** Read-only scopes V1 is permitted to request. Write scopes are a V2 decision. */
export const GOOGLE_CALENDAR_V1_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

/**
 * A provider connection. OAuth tokens and the Canvas feed URL are deliberately
 * not part of it; they live encrypted in a separate server-only store.
 */
export const ConnectionSchema = z.object({
  id: CalendarConnectionIdSchema,
  ownerId: UserIdSchema,
  provider: ProviderSchema,
  status: ConnectionStatusSchema,
  /** Provider account label (e.g. email) shown to the user; treat as personal data. */
  accountLabel: z.string().nullable(),
  lastSyncedAt: InstantSchema.nullable(),
  lastErrorCode: z.string().nullable(),
  /** Lease start: a sync is running while this is recent. */
  syncStartedAt: InstantSchema.nullable(),
});
export type Connection = z.infer<typeof ConnectionSchema>;

/** One calendar of a connection (a Google calendar, or the single Canvas feed). */
export const CalendarSourceSchema = z.object({
  id: CalendarSourceIdSchema,
  ownerId: UserIdSchema,
  connectionId: CalendarConnectionIdSchema,
  externalId: z.string(),
  name: z.string(),
  color: z.string().nullable(),
  /** The Google calendar's own zone; null for Canvas. */
  timeZone: TimeZoneIdSchema.nullable(),
  included: z.boolean(),
  defaultLifeAreaId: LifeAreaIdSchema.nullable(),
  /** Google incremental-sync cursor. Server-only. */
  syncToken: z.string().nullable(),
  etag: z.string().nullable(),
  lastSyncedAt: InstantSchema.nullable(),
  /** Last full Google window pull; null until the first. */
  windowPulledAt: InstantSchema.nullable(),
});
export type CalendarSource = z.infer<typeof CalendarSourceSchema>;

/** Whether data synced at `lastSyncedAt` is due for a refresh at `now`. */
export function isStale(lastSyncedAt: Instant | null, now: Instant, minutes = 5): boolean {
  return lastSyncedAt === null || Date.parse(now) - Date.parse(lastSyncedAt) >= minutes * 60_000;
}
