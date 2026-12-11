import { requireActor, type Actor } from "@/modules/shared/application";
import {
  canonicalInstant,
  DomainError,
  InstantSchema,
  type CalendarConnectionId,
  type Instant,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import {
  canvasItemToDraft,
  GOOGLE_WINDOW_AHEAD_DAYS,
  GOOGLE_WINDOW_BACK_DAYS,
  isStale,
  parseCanvasFeedUrl,
  suggestDefaultAreaId,
  type CalendarSource,
  type Connection,
  type ImportedEventDraft,
  type SyncedTaskDraft,
} from "../domain";
import { eventInstantRange } from "@/modules/events/domain/event";
import { importCanvas, importGoogle } from "./import";
import {
  IntegrationError,
  type CalendarSourceInput,
  type GoogleCalendar,
  type IntegrationDeps,
} from "./ports";

export type SyncDeps = Pick<
  IntegrationDeps,
  | "connections"
  | "secrets"
  | "sources"
  | "items"
  | "events"
  | "imports"
  | "google"
  | "canvas"
  | "profiles"
  | "areas"
  | "embedder"
  | "examples"
  | "people"
  | "warn"
>;

const LEASE_SECONDS = 120;
const DAY_MS = 86_400_000;
const WINDOW_REFRESH_DAYS = 7; // a weekly full pull rolls the window forward

/** A failure as a code only, so no title, URL or token can reach storage or logs. */
const errorCode = (error: unknown) =>
  error instanceof IntegrationError ? error.code : "sync_failed";

type RunResult = { changed: boolean; failure: string | null };

/**
 * Pulls one connection's changes. Only for trusted callers (other use cases,
 * cron). Failures are stored on the connection as codes, and returned, never thrown.
 */
export async function syncConnection(
  ownerId: UserId,
  connectionId: CalendarConnectionId,
  deps: SyncDeps,
  now: Instant,
): Promise<RunResult> {
  const connection = (await deps.connections.list(ownerId)).find((c) => c.id === connectionId);
  if (!connection) return { changed: false, failure: null };
  if (!(await deps.connections.tryStartSync(ownerId, connectionId, now, LEASE_SECONDS))) {
    return { changed: false, failure: null };
  }

  try {
    const result =
      connection.provider === "google"
        ? await syncGoogle(connection, deps, now)
        : await syncCanvas(connection, deps, now);
    await deps.connections.finishSync(
      ownerId,
      connectionId,
      result.failure === null
        ? { ok: true, at: now }
        : { ok: false, code: result.failure, status: "error" },
    );
    return result;
  } catch (error) {
    const code = errorCode(error);
    const status = code === "google_reauth" ? "needs_reauth" : "error";
    await deps.connections.finishSync(ownerId, connectionId, { ok: false, code, status });
    return { changed: false, failure: code };
  }
}

async function syncGoogle(
  connection: Connection,
  deps: SyncDeps,
  now: Instant,
): Promise<RunResult> {
  const { ownerId } = connection;
  const refreshToken = await deps.secrets.get(ownerId, connection.id);
  if (refreshToken === null) throw new IntegrationError("google_reauth");
  const accessToken = await deps.google.accessToken(refreshToken);
  const profileZone = await zoneOf(ownerId, deps);

  let changed = false;
  let failure: string | null = null;
  // Refresh the list first, so new calendars show in the picker and gone ones stop failing.
  try {
    const calendars = await deps.google.listCalendars(accessToken);
    const gone = await mergeGoogleCalendars(ownerId, connection.id, calendars, deps);
    for (const source of gone.filter((s) => s.included)) {
      await retireSource(source, deps);
      changed = true;
    }
  } catch (error) {
    const code = errorCode(error);
    if (code === "google_reauth") throw error;
    failure = code; // the stored calendars still sync
  }

  const sources = (await deps.sources.list(ownerId, connection.id)).filter((s) => s.included);
  for (const source of sources) {
    try {
      const count = await syncGoogleSource(source, accessToken, profileZone, deps, now);
      changed ||= count > 0;
    } catch (error) {
      const code = errorCode(error);
      if (code === "google_reauth") throw error;
      if (code === "google_calendar_gone") {
        await retireSource(source, deps);
        changed = true;
      } else failure ??= code;
    }
  }
  return { changed, failure };
}

/**
 * Merges Google's calendar list into the stored sources. New calendars arrive with a suggested
 * area, ticked only if primary; existing choices are kept. Returns the stored sources Google no
 * longer lists.
 */
export async function mergeGoogleCalendars(
  ownerId: UserId,
  connectionId: CalendarConnectionId,
  calendars: GoogleCalendar[],
  deps: Pick<IntegrationDeps, "sources" | "areas" | "imports">,
): Promise<CalendarSource[]> {
  const [existing, areas] = await Promise.all([
    deps.sources.list(ownerId, connectionId),
    deps.areas.list(ownerId),
  ]);
  const previous = new Map(existing.map((s) => [s.externalId, s]));
  // Only new or renamed/recoloured calendars are written, so a routine sync can't overwrite a
  // picker save that lands between this read and the write.
  const changed = calendars.filter((calendar) => {
    const kept = previous.get(calendar.externalId);
    return (
      !kept ||
      kept.name !== calendar.name ||
      kept.color !== calendar.color ||
      kept.timeZone !== calendar.timeZone
    );
  });
  await deps.sources.upsertMany(
    ownerId,
    connectionId,
    changed.map((calendar): CalendarSourceInput => {
      const kept = previous.get(calendar.externalId);
      return {
        externalId: calendar.externalId,
        name: calendar.name,
        color: calendar.color,
        timeZone: calendar.timeZone,
        included: kept ? kept.included : calendar.primary,
        defaultLifeAreaId: kept
          ? kept.defaultLifeAreaId
          : suggestDefaultAreaId(calendar.name, "google", areas),
      };
    }),
  );
  // A calendar new to this connection may be one disconnected before: its imports point at it again.
  const added = changed.filter((calendar) => !previous.has(calendar.externalId));
  if (added.length > 0) {
    const stored = await deps.sources.list(ownerId, connectionId);
    for (const calendar of added) {
      const source = stored.find((s) => s.externalId === calendar.externalId);
      if (!source) continue;
      await deps.imports.relinkSource(
        ownerId,
        { provider: "google", calendarExternalId: calendar.externalId },
        source.id,
      );
    }
  }
  // Google always lists the primary calendar, so an empty list is a glitch, not all gone.
  if (calendars.length === 0) return [];
  const listed = new Set(calendars.map((c) => c.externalId));
  return existing.filter((s) => !listed.has(s.externalId));
}

/** A calendar deleted or unshared at Google: untick it and drop its cursors. Its events stay. */
async function retireSource(source: CalendarSource, deps: SyncDeps): Promise<void> {
  await deps.sources.update(source.ownerId, source.id, {
    included: false,
    syncToken: null,
    windowPulledAt: null,
  });
}

async function syncGoogleSource(
  source: CalendarSource,
  accessToken: string,
  viewerZone: TimeZoneId,
  deps: SyncDeps,
  now: Instant,
): Promise<number> {
  const { ownerId } = source;
  const window = {
    timeMin: shiftDays(now, -GOOGLE_WINDOW_BACK_DAYS),
    timeMax: shiftDays(now, GOOGLE_WINDOW_AHEAD_DAYS),
  };
  const list = (query: { syncToken: string } | typeof window) =>
    deps.google.listEvents(accessToken, source.externalId, query);

  let page;
  // Past the refresh age the token is ignored, so the window pull reaches events it never covered.
  const windowFresh =
    source.windowPulledAt !== null &&
    Date.parse(now) - Date.parse(source.windowPulledAt) <= WINDOW_REFRESH_DAYS * DAY_MS;
  const token = windowFresh ? source.syncToken : null;
  let windowPull = token === null;
  try {
    page = await list(token === null ? window : { syncToken: token });
  } catch (error) {
    // A 410: the token is gone, so re-pull the window; `imports` keeps it duplicate-free.
    if (errorCode(error) !== "google_sync_token_expired" || token === null) throw error;
    await deps.sources.update(ownerId, source.id, { syncToken: null });
    page = await list(window);
    windowPull = true;
  }

  // Only never-seen items are imported: an item missing from a window pull stays in Orbit.
  const count = await importGoogle(ownerId, source, page.items, {
    deps,
    accessToken,
    window,
    viewerZone,
    now,
  });
  await deps.sources.update(ownerId, source.id, {
    syncToken: page.nextSyncToken,
    lastSyncedAt: now,
    ...(windowPull && { windowPulledAt: now }),
  });
  return count;
}

async function syncCanvas(
  connection: Connection,
  deps: SyncDeps,
  now: Instant,
): Promise<RunResult> {
  const { ownerId } = connection;
  const [secret, [source]] = await Promise.all([
    deps.secrets.get(ownerId, connection.id),
    deps.sources.list(ownerId, connection.id),
  ]);
  if (secret === null || source === undefined) throw new IntegrationError("sync_failed");
  if (!source.included) return { changed: false, failure: null };

  const feed = await deps.canvas.fetch(parseCanvasFeedUrl(secret), source.etag);
  if (feed.status === "not_modified") return { changed: false, failure: null };

  const viewerZone = await zoneOf(ownerId, deps);
  const tasks: SyncedTaskDraft[] = [];
  const events: { externalId: string; draft: ImportedEventDraft }[] = [];
  for (const item of feed.items) {
    const mapped = canvasItemToDraft(item, viewerZone);
    if (mapped.kind === "task") tasks.push(mapped.draft);
    else events.push(mapped);
  }
  // The feed's own span, so the duplicate check sees every existing class it could match.
  const ranges = events.map((e) => eventInstantRange(e.draft.timing, viewerZone));
  const window =
    ranges.length === 0
      ? { timeMin: now, timeMax: now }
      : {
          timeMin: canonicalInstant(Math.min(...ranges.map((r) => Date.parse(r.start)))),
          timeMax: canonicalInstant(Math.max(...ranges.map((r) => Date.parse(r.end)))),
        };
  const count =
    (await deps.items.upsertTasks(ownerId, source, tasks, now)) +
    (await importCanvas(ownerId, source, events, { deps, window, viewerZone, now })) +
    (await deps.items.deleteUpcomingMissing(
      ownerId,
      source.id,
      feed.items.map((item) => item.uid),
      now,
    ));
  await deps.sources.update(ownerId, source.id, { etag: feed.etag, lastSyncedAt: now });
  return { changed: count > 0, failure: null };
}

/** Told about a connection whose sync threw (e.g. storage down): its id and a code, nothing else. */
export type SyncFailureLog = (fields: { connectionId: CalendarConnectionId; code: string }) => void;

/** Syncs the actor's connections that are stale and don't need reconnecting. */
export function syncIfStale(
  actor: Actor | null,
  deps: SyncDeps,
  now: Instant,
  log: SyncFailureLog,
) {
  return syncEach(actor, deps, now, log, (c) => isStale(c.lastSyncedAt, now));
}

/** Syncs all the actor's connections that don't need reconnecting, fresh or not. */
export function syncNow(actor: Actor | null, deps: SyncDeps, now: Instant, log: SyncFailureLog) {
  return syncEach(actor, deps, now, log, () => true);
}

async function syncEach(
  actor: Actor | null,
  deps: SyncDeps,
  now: Instant,
  log: SyncFailureLog,
  due: (connection: Connection) => boolean,
): Promise<{ changed: boolean }> {
  const { userId } = requireActor(actor);
  const connections = (await deps.connections.list(userId))
    .filter((c) => c.status !== "needs_reauth" && due(c))
    // One at a time, Google first: each sync's duplicate check must see the other's committed
    // events, so a Canvas copy of a Google class is skipped instead of kept beside it.
    .sort((a, b) => Number(a.provider !== "google") - Number(b.provider !== "google"));
  let changed = false;
  for (const connection of connections) {
    // One connection's storage failure must not hide another's changes.
    try {
      const result = await syncConnection(userId, connection.id, deps, now);
      changed ||= result.changed;
    } catch (reason) {
      const code =
        reason instanceof IntegrationError || reason instanceof DomainError
          ? reason.code
          : "sync_failed";
      log({ connectionId: connection.id, code });
    }
  }
  return { changed };
}

async function zoneOf(ownerId: UserId, deps: Pick<SyncDeps, "profiles">): Promise<TimeZoneId> {
  const profile = await deps.profiles.get(ownerId);
  if (profile === null) throw new DomainError("not_found", "Profile not found");
  return profile.timeZone;
}

const shiftDays = (at: Instant, days: number): Instant =>
  InstantSchema.parse(new Date(Date.parse(at) + days * DAY_MS).toISOString());
