import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import type {
  CalendarConnectionId,
  CalendarSourceId,
  Instant,
  InstantRange,
  LifeAreaId,
  TimeZoneId,
  UserId,
} from "@/modules/shared/domain";
import type {
  CalendarSource,
  CanvasIcalItem,
  Connection,
  ConnectionStatus,
  Provider,
  StoredEvent,
  StoredTask,
  SyncedEventDraft,
  SyncedTaskDraft,
} from "../domain";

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
 * Upserts write only source-owned columns; a task's `status` is never written by a sync.
 * Counts are the rows changed.
 */
export interface SyncedItemRepository {
  upsertEvents(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedEventDraft[],
    now: Instant,
  ): Promise<number>;
  cancelEvents(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    externalIds: string[],
    now: Instant,
  ): Promise<number>;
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
  /** Deletes the source's events overlapping `range` whose external id is not in `keepExternalIds`. */
  deleteEventsMissingInRange(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    range: InstantRange,
  ): Promise<number>;
  deleteBySource(ownerId: UserId, sourceId: CalendarSourceId): Promise<void>;
  listRange(
    ownerId: UserId,
    range: InstantRange,
  ): Promise<{ events: StoredEvent[]; tasks: StoredTask[] }>;
  /** Every synced item of the owner, whatever its dates (for the export). */
  listAll(ownerId: UserId): Promise<{ events: StoredEvent[]; tasks: StoredTask[] }>;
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

export interface IntegrationDeps {
  connections: ConnectionRepository;
  secrets: SecretStore;
  sources: CalendarSourceRepository;
  items: SyncedItemRepository;
  google: GoogleCalendarClient;
  canvas: CanvasFeedClient;
  areas: LifeAreaRepository;
  profiles: ProfileRepository;
}
