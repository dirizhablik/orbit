import { z } from "zod";
import type { Sealed } from "@/infrastructure/crypto/secret-box";
import { EventTimingSchema } from "@/modules/events/domain/event";
import {
  CalendarSourceSchema,
  ConnectionSchema,
  type CalendarSource,
  type Connection,
  type Provider,
  type StoredEvent,
  type StoredTask,
  type SyncedEventDraft,
  type SyncedTaskDraft,
} from "@/modules/integrations/domain";
import { LifeAreaSchema, type LifeArea } from "@/modules/life-areas/domain";
import { UserProfileSchema, type UserProfile } from "@/modules/profile/domain";
import {
  CalendarSourceIdSchema,
  DomainError,
  EventIdSchema,
  TaskIdSchema,
  type UserId,
} from "@/modules/shared/domain";
import { TaskDeadlineSchema, TaskStatusSchema } from "@/modules/tasks/domain";
import type { Database } from "./database.types";

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
type LifeAreaRow = Database["public"]["Tables"]["life_areas"]["Row"];

/** Postgres returns `+00:00`; the domain wants `Z`. */
const instant = (value: string): string => new Date(value).toISOString();

/** Row content never goes into the error: a bad row reports only its table. */
function parseRow<T>(table: string, result: { success: boolean; data?: T }): T {
  if (!result.success || result.data === undefined) {
    throw new DomainError("storage_failed", `Invalid ${table} row`);
  }
  return result.data;
}

export function profileFromRow(row: ProfileRow): UserProfile {
  return parseRow(
    "profiles",
    UserProfileSchema.safeParse({
      id: row.id,
      displayName: row.display_name,
      timeZone: row.time_zone,
      preferences: { weekStartsOn: row.week_starts_on, timeFormat: row.time_format },
      onboardingStatus: row.onboarding_status,
      createdAt: instant(row.created_at),
      updatedAt: instant(row.updated_at),
    }),
  );
}

export function lifeAreaFromRow(row: LifeAreaRow): LifeArea {
  return parseRow(
    "life_areas",
    LifeAreaSchema.safeParse({
      id: row.id,
      ownerId: row.owner_id,
      name: row.name,
      kind: row.kind,
      color: row.color,
      description: row.description,
      weight: row.weight,
      sortOrder: row.sort_order,
      archivedAt: row.archived_at === null ? null : instant(row.archived_at),
      createdAt: instant(row.created_at),
      updatedAt: instant(row.updated_at),
    }),
  );
}

type ConnectionRow = Database["public"]["Tables"]["connections"]["Row"];
type CalendarSourceRow = Database["public"]["Tables"]["calendar_sources"]["Row"];
type EventRow = Database["public"]["Tables"]["events"]["Row"];
type TaskRow = Database["public"]["Tables"]["tasks"]["Row"];
type SecretRow = Database["public"]["Tables"]["connection_secrets"]["Row"];

const maybeInstant = (value: string | null) => (value === null ? null : instant(value));

export function connectionFromRow(row: ConnectionRow): Connection {
  return parseRow(
    "connections",
    ConnectionSchema.safeParse({
      id: row.id,
      ownerId: row.owner_id,
      provider: row.provider,
      status: row.status,
      accountLabel: row.account_label,
      lastSyncedAt: maybeInstant(row.last_synced_at),
      lastErrorCode: row.last_error_code,
      syncStartedAt: maybeInstant(row.sync_started_at),
    }),
  );
}

export function calendarSourceFromRow(row: CalendarSourceRow): CalendarSource {
  return parseRow(
    "calendar_sources",
    CalendarSourceSchema.safeParse({
      id: row.id,
      ownerId: row.owner_id,
      connectionId: row.connection_id,
      externalId: row.external_id,
      name: row.name,
      color: row.color,
      timeZone: row.time_zone,
      included: row.included,
      defaultLifeAreaId: row.default_life_area_id,
      syncToken: row.sync_token,
      etag: row.etag,
      lastSyncedAt: maybeInstant(row.last_synced_at),
      windowPulledAt: maybeInstant(row.window_pulled_at),
    }),
  );
}

const StoredEventSchema = z.object({
  id: EventIdSchema,
  calendarSourceId: CalendarSourceIdSchema,
  source: z.enum(["google", "canvas"]),
  externalId: z.string(),
  icalUid: z.string().nullable(),
  etag: z.string().nullable(),
  timing: EventTimingSchema,
  title: z.string(),
  notes: z.string().nullable(),
  location: z.string().nullable(),
  busy: z.boolean(),
  cancelled: z.boolean(),
});

const StoredTaskSchema = z.object({
  id: TaskIdSchema,
  calendarSourceId: CalendarSourceIdSchema,
  externalId: z.string(),
  title: z.string(),
  due: TaskDeadlineSchema.nullable(),
  status: TaskStatusSchema,
});

export function storedEventFromRow(row: EventRow): StoredEvent {
  const timing =
    row.start_at === null
      ? { kind: "all_day", startDate: row.start_date, endDate: row.end_date }
      : {
          kind: "timed",
          start: instant(row.start_at),
          end: maybeInstant(row.end_at),
          timeZone: row.time_zone,
        };
  return parseRow(
    "events",
    StoredEventSchema.safeParse({
      id: row.id,
      calendarSourceId: row.calendar_source_id,
      source: row.source,
      externalId: row.external_id,
      icalUid: row.ical_uid,
      etag: row.etag,
      timing,
      title: row.title,
      notes: row.notes,
      location: row.location,
      busy: row.busy,
      cancelled: row.cancelled,
    }),
  );
}

export function storedTaskFromRow(row: TaskRow): StoredTask {
  const due =
    row.due_at !== null
      ? { kind: "instant", at: instant(row.due_at) }
      : row.due_date !== null
        ? { kind: "date", date: row.due_date, timeZone: row.due_time_zone }
        : null;
  return parseRow(
    "tasks",
    StoredTaskSchema.safeParse({
      id: row.id,
      calendarSourceId: row.calendar_source_id,
      externalId: row.external_id,
      title: row.title,
      due,
      status: row.status,
    }),
  );
}

/** Source-owned columns only: never status, life area or created_at. */
export function eventToRow(
  ownerId: UserId,
  source: CalendarSource,
  provider: Provider,
  draft: SyncedEventDraft,
) {
  const { timing } = draft;
  return {
    owner_id: ownerId,
    source: provider,
    calendar_source_id: source.id,
    external_id: draft.externalId,
    ical_uid: draft.icalUid,
    etag: draft.etag,
    // Every timing column is written, so a timed event can become all-day and back.
    start_at: timing.kind === "timed" ? timing.start : null,
    end_at: timing.kind === "timed" ? timing.end : null,
    time_zone: timing.kind === "timed" ? timing.timeZone : null,
    start_date: timing.kind === "all_day" ? timing.startDate : null,
    end_date: timing.kind === "all_day" ? timing.endDate : null,
    title: draft.title,
    notes: draft.notes,
    location: draft.location,
    busy: draft.busy,
    cancelled: draft.cancelled,
  };
}

/** Source-owned columns only: a task's status is the user's and never written by a sync. */
export function taskToRow(ownerId: UserId, source: CalendarSource, draft: SyncedTaskDraft) {
  const { due } = draft;
  return {
    owner_id: ownerId,
    source: "canvas",
    calendar_source_id: source.id,
    external_id: draft.externalId,
    title: draft.title,
    due_at: due?.kind === "instant" ? due.at : null,
    due_date: due?.kind === "date" ? due.date : null,
    due_time_zone: due?.kind === "date" ? due.timeZone : null,
  };
}

// supabase-js has no Buffer support, so bytea travels as Postgres hex text (`\x…`).
const toHex = (bytes: Buffer) => `\\x${bytes.toString("hex")}`;
const fromHex = (text: string) => Buffer.from(text.replace(/^\\x/, ""), "hex");

export function sealedToRow(sealed: Sealed) {
  return {
    ciphertext: toHex(sealed.ciphertext),
    iv: toHex(sealed.iv),
    auth_tag: toHex(sealed.authTag),
    key_version: sealed.keyVersion,
  };
}

export function sealedFromRow(
  row: Pick<SecretRow, "ciphertext" | "iv" | "auth_tag" | "key_version">,
): Sealed {
  return {
    ciphertext: fromHex(row.ciphertext),
    iv: fromHex(row.iv),
    authTag: fromHex(row.auth_tag),
    keyVersion: row.key_version,
  };
}
