import { z } from "zod";
import {
  CalendarConnectionIdSchema,
  InstantSchema,
  OwnedEntityFields,
} from "@/modules/shared/domain";

/**
 * An external calendar provider connection. OAuth tokens are deliberately
 * *not* part of it; they live in a separate server-only store, encrypted at
 * rest (docs/THREAT_MODEL.md, T-OAUTH). This full record is still server-side
 * (it holds the sync cursor); send `CalendarConnectionViewSchema` to clients.
 */
export const CalendarProviderSchema = z.enum(["google"]);
export type CalendarProvider = z.infer<typeof CalendarProviderSchema>;

export const CalendarConnectionStatusSchema = z.enum([
  "active",
  "needs_reauth",
  "revoked",
  "error",
]);

/** Read-only scopes V1 is permitted to request. Write scopes are a V2 decision. */
export const GOOGLE_CALENDAR_V1_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

export const CalendarConnectionSchema = z.object({
  id: CalendarConnectionIdSchema,
  ...OwnedEntityFields,
  provider: CalendarProviderSchema,
  /** Provider account label (e.g. email) shown to the user; treat as personal data. */
  accountLabel: z.string().max(320),
  /** Scopes actually granted. V1 requests read-only scopes only. */
  grantedScopes: z.array(z.enum(GOOGLE_CALENDAR_V1_SCOPES)).max(20),
  status: CalendarConnectionStatusSchema,
  /** Calendars the user chose to mirror, by provider calendar id. */
  selectedCalendarIds: z.array(z.string().min(1).max(1024)).max(100),
  lastSyncedAt: InstantSchema.nullable(),
  /** Opaque provider incremental-sync cursor (Google `syncToken`). Server-only. */
  syncCursor: z.string().max(2048).nullable(),
  lastErrorCode: z.string().max(64).nullable(),
});
export type CalendarConnection = z.infer<typeof CalendarConnectionSchema>;

/** The client-facing shape: no sync cursor. `accountLabel` is the user's own data. */
export const CalendarConnectionViewSchema = CalendarConnectionSchema.omit({ syncCursor: true });
export type CalendarConnectionView = z.infer<typeof CalendarConnectionViewSchema>;
