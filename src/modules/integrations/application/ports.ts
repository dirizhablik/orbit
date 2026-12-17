import type { GuessDeps, GuessEventRepository } from "@/modules/area-guess/application/ports";
import type { EventOrigin, NewEvent, StoredEvent } from "@/modules/events/domain/stored-event";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import type { Task } from "@/modules/tasks/domain";
import type {
  CalendarConnectionId,
  CalendarSourceId,
  EventId,
  Instant,
  InstantRange,
  LifeAreaId,
  LocalDate,
  TaskId,
  TimeZoneId,
  UserId,
} from "@/modules/shared/domain";
import type {
  CalendarSource,
  CanvasIcalItem,
  Connection,
  ConnectionStatus,
  Provider,
  SyncedTaskDraft,
} from "../domain";
import type { ImportKey, ImportRecord, ListedImport } from "../domain/imports";

export type { ImportKey, ImportRecord, ListedImport };

/** A provider failure, carried as a code only: never titles, URLs or tokens. */
export class IntegrationError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "IntegrationError";
  }
}

export type SyncOutcome =
  { ok: true; at: Instant } | { ok: false; code: string; status: ConnectionStatus };

export interface ConnectionRepository {
  list(ownerId: UserId): Promise<Connection[]>;
  get(ownerId: UserId, provider: Provider): Promise<Connection | null>;
  /** Creates the connection, or reactivates the existing one (status active, error cleared). */
  upsert(
    ownerId: UserId,
    provider: Provider,
    accountLabel: string | null,
    now: Instant,
  ): Promise<Connection>;
  /** Takes the sync lease unless another sync started less than `leaseSeconds` ago. */
  tryStartSync(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    now: Instant,
    leaseSeconds: number,
  ): Promise<boolean>;
  /** Records the outcome and releases the lease. */
  finishSync(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    outcome: SyncOutcome,
  ): Promise<void>;
  /** Cascades to the secret, the sources and their synced items. */
  delete(ownerId: UserId, connectionId: CalendarConnectionId): Promise<void>;
}

/** Encrypted, server-only store for refresh tokens and feed URLs. */
export interface SecretStore {
  put(ownerId: UserId, connectionId: CalendarConnectionId, plaintext: string): Promise<void>;
  get(ownerId: UserId, connectionId: CalendarConnectionId): Promise<string | null>;
}

export interface CalendarSourceInput {
  externalId: string;
  name: string;
  color: string | null;
  timeZone: TimeZoneId | null;
  included: boolean;
  defaultLifeAreaId: LifeAreaId | null;
}

export type CalendarSourcePatch = Partial<
  Pick<
    CalendarSource,
    "included" | "defaultLifeAreaId" | "syncToken" | "etag" | "lastSyncedAt" | "windowPulledAt"
  >
>;

export interface CalendarSourceRepository {
  list(ownerId: UserId, connectionId?: CalendarConnectionId): Promise<CalendarSource[]>;
  /** Inserts or updates by external id; the caller passes the choices to keep. */
  upsertMany(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    sources: CalendarSourceInput[],
  ): Promise<void>;
  update(ownerId: UserId, sourceId: CalendarSourceId, patch: CalendarSourcePatch): Promise<void>;
}

/**
 * Synced tasks (events are Orbit's own: `EventRepository`). Upserts write only source-owned
 * columns; a task's `status` is never written by a sync. Counts are the rows changed.
 */
export interface SyncedItemRepository {
  upsertTasks(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedTaskDraft[],
    now: Instant,
  ): Promise<number>;
  /** Deletes the source's items not in `keepExternalIds` that are still upcoming at `now`. */
  deleteUpcomingMissing(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    now: Instant,
  ): Promise<number>;
  deleteBySource(ownerId: UserId, sourceId: CalendarSourceId): Promise<void>;
  listRange(ownerId: UserId, range: InstantRange): Promise<{ tasks: Task[] }>;
  /** The owner's tasks with these ids, any source (for tasks linked to events). */
  listByIds(ownerId: UserId, ids: readonly TaskId[]): Promise<Task[]>;
  /** Every task of the owner, any source, whatever its dates (for the export). */
  listAll(ownerId: UserId): Promise<{ tasks: Task[] }>;
}

type EventWithOrigin = StoredEvent & { origin: EventOrigin | null };

/** With the guessing reads and `setAreas`, the guessing pass can run on the sync's wiring. */
export interface EventRepository extends GuessEventRepository {
  /**
   * One-offs and exceptions whose own timing overlaps `range`; series whose own start is before
   * `range.end` (the rule decides later); and every exception key (series id + original start) of
   * those series. With each event, its origin.
   */
  listRange(
    ownerId: UserId,
    range: InstantRange,
  ): Promise<{
    events: EventWithOrigin[];
    series: EventWithOrigin[];
    exceptionKeys: { recurringEventId: EventId; originalStart: Instant | LocalDate }[];
  }>;
  listAll(ownerId: UserId): Promise<StoredEvent[]>;
  /** Imported events of a calendar whose area the user hasn't set. */
  listAutoArea(
    ownerId: UserId,
    calendarSourceId: CalendarSourceId,
  ): Promise<Pick<StoredEvent, "id" | "title" | "lifeAreaId">[]>;
  /** crypto.randomUUID, so exceptions can reference a series in one batch. */
  newId(): EventId;
}

export interface ImportWrite extends ImportKey {
  icalUid: string | null;
  calendarSourceId: CalendarSourceId;
  calendarName: string;
  eventId: EventId | null;
}

export interface ImportRepository {
  /** The records among `externalIds` for one calendar. */
  seen(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    externalIds: string[],
  ): Promise<Map<string, ImportRecord>>;
  /** iCalUIDs already imported from any other calendar of the owner. */
  seenIcalUids(
    ownerId: UserId,
    icalUids: string[],
    exceptCalendarExternalId: string,
  ): Promise<Set<string>>;
  /** `import_events` in one transaction. Returns events inserted. */
  commit(
    ownerId: UserId,
    batch: { events: NewEvent[]; imports: ImportWrite[]; replace: EventId[] },
  ): Promise<number>;
  listAll(ownerId: UserId): Promise<ListedImport[]>;
  /** Points one calendar's unlinked imports (left by a disconnect) at its new source. */
  relinkSource(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    calendarSourceId: CalendarSourceId,
  ): Promise<void>;
}

export interface GoogleCalendar {
  externalId: string;
  name: string;
  color: string | null;
  primary: boolean;
  timeZone: TimeZoneId;
}

/**
 * Throws `IntegrationError` with `google_denied` (exchange: no refresh token),
 * `google_scope_missing` (exchange: a scope unticked on consent), `google_reauth`,
 * `google_sync_token_expired`, `google_calendar_gone` (listEvents: that calendar was deleted or
 * unshared), `google_rate_limited` or `google_unavailable`.
 */
export interface GoogleCalendarClient {
  exchangeCode(
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<{ refreshToken: string; email: string | null }>;
  accessToken(refreshToken: string): Promise<string>;
  listCalendars(accessToken: string): Promise<GoogleCalendar[]>;
  listEvents(
    accessToken: string,
    calendarId: string,
    query: { syncToken: string } | { timeMin: Instant; timeMax: Instant },
  ): Promise<{ items: unknown[]; nextSyncToken: string }>;
  /** Every instance of one recurring event inside the window, raw. */
  listInstances(
    accessToken: string,
    calendarId: string,
    eventId: string,
    window: { timeMin: Instant; timeMax: Instant },
  ): Promise<unknown[]>;
  revoke(refreshToken: string): Promise<void>;
}

/** Throws `IntegrationError` with `canvas_unreachable`, `canvas_not_a_feed` or `canvas_blocked_address`. */
export interface CanvasFeedClient {
  fetch(
    url: URL,
    etag: string | null,
  ): Promise<
    { status: "not_modified" } | { status: "ok"; etag: string | null; items: CanvasIcalItem[] }
  >;
}

/** With the guessing ports: imported Google events get their areas guessed. */
export interface IntegrationDeps extends GuessDeps {
  connections: ConnectionRepository;
  secrets: SecretStore;
  sources: CalendarSourceRepository;
  items: SyncedItemRepository;
  events: EventRepository;
  imports: ImportRepository;
  google: GoogleCalendarClient;
  canvas: CanvasFeedClient;
  areas: LifeAreaRepository;
  profiles: ProfileRepository;
}
