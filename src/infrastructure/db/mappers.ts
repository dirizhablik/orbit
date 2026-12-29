import { z } from "zod";
import type { Sealed } from "@/infrastructure/crypto/secret-box";
import type { StoredFields } from "@/modules/events/application/ports";
import type { RestorableEvent } from "@/modules/events/domain/edit";
import type { SeriesFields, SeriesWrite } from "@/modules/events/domain/series-edit";
import { EventTimingSchema, type EventTiming } from "@/modules/events/domain/event";
import { formatRule, parseRule, RepeatRuleSchema } from "@/modules/events/domain/recurrence";
import type { NewEvent, StoredEvent } from "@/modules/events/domain/stored-event";
import {
  CalendarSourceSchema,
  ConnectionSchema,
  type CalendarSource,
  type Connection,
  type SyncedTaskDraft,
} from "@/modules/integrations/domain";
import { HabitSchema, type Habit } from "@/modules/habits/domain";
import {
  ChecklistItemSchema,
  LifeAreaSchema,
  PersonSchema,
  type ChecklistItem,
  type LifeArea,
  type Person,
} from "@/modules/life-areas/domain";
import { UserProfileSchema, type UserProfile } from "@/modules/profile/domain";
import {
  DomainError,
  canonicalInstant,
  EventIdSchema,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  TaskIdSchema,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import { TaskSchema, type Task } from "@/modules/tasks/domain";
import type { Database } from "./database.types";

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
type LifeAreaRow = Database["public"]["Tables"]["life_areas"]["Row"];

/** Postgres returns `+00:00`; the domain wants `Z`. */
export const instant = (value: string): string => canonicalInstant(value);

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
      preferences: {
        weekStartsOn: row.week_starts_on,
        timeFormat: row.time_format,
        askOrbitAi: row.ai_enabled,
      },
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
      counts: row.counts,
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

export function eventFromRow(row: EventRow): StoredEvent {
  const timing = parseRow(
    "events",
    EventTimingSchema.safeParse(
      row.start_at === null
        ? { kind: "all_day", startDate: row.start_date, endDate: row.end_date }
        : {
            kind: "timed",
            start: instant(row.start_at),
            end: maybeInstant(row.end_at),
            timeZone: row.time_zone,
          },
    ),
  );
  // A stored rule that no longer parses is a bug or corruption: fail loudly, never skip the series.
  const rule = row.recurrence === null ? null : parseRule(row.recurrence, timing);
  if (rule === "unsupported") throw new DomainError("internal", "Stored repeat rule is invalid");
  const originalStart =
    row.original_start_at !== null
      ? InstantSchema.parse(instant(row.original_start_at))
      : row.original_start_date !== null
        ? LocalDateSchema.parse(row.original_start_date)
        : null;
  return parseRow(
    "events",
    StoredEventSchema.safeParse({
      id: row.id,
      timing,
      title: row.title,
      notes: row.notes,
      location: row.location,
      meetingLink: row.meeting_link,
      busy: row.busy,
      cancelled: row.cancelled,
      lifeAreaId: row.life_area_id,
      alsoLifeAreaIds: row.also_life_area_id === null ? [] : [row.also_life_area_id],
      areaGuess: row.area_guess,
      areaSetByUser: row.area_set_by_user,
      taskId: row.task_id,
      rule,
      recurringEventId: row.recurring_event_id,
      originalStart,
      createdAt: instant(row.created_at),
      updatedAt: instant(row.updated_at),
    }),
  );
}

/**
 * The one `also_life_area_id` column holds at most one extra.
 * shortcut: refuses a longer list until the extras get their own table (7b Task 3).
 */
export function oneExtra(ids: readonly LifeAreaId[]): LifeAreaId | null {
  if (ids.length > 1) throw new DomainError("validation_failed", "At most one extra area");
  return ids[0] ?? null;
}

/** The `events` column names, as `import_events` reads them from JSON. */
export function newEventToJson(event: NewEvent) {
  const { timing, originalStart } = event;
  const timed = timing.kind === "timed";
  return {
    id: event.id,
    ...timingToRow(timing),
    title: event.title,
    notes: event.notes,
    location: event.location,
    meeting_link: event.meetingLink,
    busy: event.busy,
    cancelled: event.cancelled,
    life_area_id: event.lifeAreaId,
    also_life_area_id: oneExtra(event.alsoLifeAreaIds),
    area_guess: event.areaGuess,
    recurrence: event.rule ? formatRule(event.rule) : null,
    recurring_event_id: event.recurringEventId,
    // An instant has a time part; a local date doesn't.
    original_start_at: originalStart !== null && timed ? originalStart : null,
    original_start_date: originalStart !== null && !timed ? originalStart : null,
    area_set_by_user: event.areaSetByUser,
    task_id: event.taskId,
  };
}

/** All five timing columns: the other kind's are null. */
function timingToRow(timing: EventTiming) {
  const timed = timing.kind === "timed";
  return {
    start_at: timed ? timing.start : null,
    end_at: timed ? timing.end : null,
    time_zone: timed ? timing.timeZone : null,
    start_date: timed ? null : timing.startDate,
    end_date: timed ? null : timing.endDate,
  };
}

/** Only the fields given; undefined keys are dropped when the update is sent as JSON. */
export function storedFieldsToRow(fields: StoredFields) {
  return {
    ...(fields.timing && timingToRow(fields.timing)),
    title: fields.title,
    life_area_id: fields.lifeAreaId,
    also_life_area_id: fields.alsoLifeAreaIds && oneExtra(fields.alsoLifeAreaIds),
    area_guess: fields.areaGuess,
    area_set_by_user: fields.areaSetByUser,
    location: fields.location,
    meeting_link: fields.meetingLink,
    notes: fields.notes,
    busy: fields.busy,
    cancelled: fields.cancelled,
  };
}

/** What restore_event reads: a one-off's columns plus created_at (the server sets the owner). */
export function restorableToJson(event: RestorableEvent) {
  const { createdAt, ...rest } = event;
  return {
    ...newEventToJson({ ...rest, rule: null, recurringEventId: null, originalStart: null }),
    created_at: createdAt,
  };
}

/** Only the keys present (null included) change in apply_series_edit; undefined drops out in JSON. */
function seriesFieldsToRow(fields: SeriesFields) {
  const { rule, recurringEventId, originalStart } = fields;
  const isDate =
    originalStart !== undefined &&
    originalStart !== null &&
    LocalDateSchema.safeParse(originalStart).success;
  return {
    ...storedFieldsToRow(fields),
    recurrence: rule === undefined ? undefined : rule && formatRule(rule),
    recurring_event_id: recurringEventId,
    ...(originalStart !== undefined && {
      original_start_at: originalStart !== null && !isDate ? originalStart : null,
      original_start_date: isDate ? originalStart : null,
    }),
  };
}

/** What apply_series_edit reads: `row` is newEventToJson (+ created_at); the server sets the owner. */
export function seriesWriteToJson(write: SeriesWrite) {
  if (write.op === "delete") return write;
  if (write.op === "update") {
    return { op: "update", id: write.id, fields: seriesFieldsToRow(write.fields) };
  }
  const { createdAt, ...event } = write.row;
  return {
    op: "insert",
    row: { ...newEventToJson(event), created_at: createdAt },
    importIds: write.importIds,
  };
}

const StoredEventSchema = z.object({
  id: EventIdSchema,
  timing: EventTimingSchema,
  title: z.string(),
  notes: z.string().nullable(),
  location: z.string().nullable(),
  meetingLink: z.string().nullable(),
  busy: z.boolean(),
  cancelled: z.boolean(),
  lifeAreaId: LifeAreaIdSchema.nullable(),
  alsoLifeAreaIds: z.array(LifeAreaIdSchema),
  areaGuess: z.enum(["confident", "unsure", "none"]).nullable(),
  areaSetByUser: z.boolean(),
  taskId: TaskIdSchema.nullable(),
  rule: RepeatRuleSchema.nullable(),
  recurringEventId: EventIdSchema.nullable(),
  originalStart: z.union([InstantSchema, LocalDateSchema]).nullable(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});

export type TaskRowWithBlock = TaskRow & {
  events?: { id: string; start_at: string | null; end_at: string | null }[] | null;
};

export function taskFromRow(row: TaskRowWithBlock): Task {
  const due =
    row.due_at !== null
      ? { kind: "instant", at: instant(row.due_at) }
      : row.due_date !== null
        ? { kind: "date", date: row.due_date, timeZone: row.due_time_zone }
        : null;
  // At most one event per task (unique index on events.task_id).
  const ev = row.events?.[0];
  return parseRow(
    "tasks",
    TaskSchema.safeParse({
      id: row.id,
      title: row.title,
      lifeAreaId: row.life_area_id,
      estimateMinutes: row.estimate_minutes,
      due,
      status: row.status,
      completedAt: row.completed_at === null ? null : instant(row.completed_at),
      source: row.source,
      calendarSourceId: row.calendar_source_id,
      externalId: row.external_id,
      block:
        ev?.start_at && ev.end_at
          ? { eventId: ev.id, start: instant(ev.start_at), end: instant(ev.end_at) }
          : null,
      createdAt: instant(row.created_at),
    }),
  );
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

type HabitRow = Database["public"]["Tables"]["habits"]["Row"];

export function habitFromRow(row: HabitRow): Habit {
  return parseRow(
    "habits",
    HabitSchema.safeParse({
      id: row.id,
      lifeAreaId: row.life_area_id,
      title: row.title,
      cadence:
        row.cadence_kind === "per_week"
          ? { kind: "per_week", times: row.cadence_n }
          : { kind: "every_days", days: row.cadence_n },
      counting: row.counting,
      keyword: row.keyword,
      active: row.active,
      createdAt: instant(row.created_at),
    }),
  );
}

type PersonRow = Database["public"]["Tables"]["people"]["Row"];

export function personFromRow(row: PersonRow): Person {
  return parseRow(
    "people",
    PersonSchema.safeParse({
      id: row.id,
      lifeAreaId: row.life_area_id,
      name: row.name,
      everyDays: row.every_days,
      lastSeenOn: row.last_seen_on,
      createdAt: instant(row.created_at),
    }),
  );
}

type ChecklistRow = Database["public"]["Tables"]["checklist_items"]["Row"];

export function checklistItemFromRow(row: ChecklistRow): ChecklistItem {
  return parseRow(
    "checklist_items",
    ChecklistItemSchema.safeParse({
      id: row.id,
      lifeAreaId: row.life_area_id,
      text: row.text,
      done: row.done,
      sortOrder: row.sort_order,
    }),
  );
}
