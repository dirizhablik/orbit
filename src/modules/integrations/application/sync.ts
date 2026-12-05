import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  type CalendarConnectionId,
  type Instant,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import {
  canvasItemToDraft,
  isStale,
  mapGoogleEvent,
  parseCanvasFeedUrl,
  type CalendarSource,
  type Connection,
  type SyncedEventDraft,
  type SyncedTaskDraft,
} from "../domain";
import { IntegrationError, type IntegrationDeps } from "./ports";

export type SyncDeps = Pick<
  IntegrationDeps,
  "connections" | "secrets" | "sources" | "items" | "google" | "canvas" | "profiles"
>;

const LEASE_SECONDS = 120;
const DAY_MS = 86_400_000;
const WINDOW_BACK_DAYS = 56; // 8 weeks
const WINDOW_AHEAD_DAYS = 182; // 26 weeks

/** A failure as a code only, so no title, URL or token can reach storage or logs. */
const errorCode = (error: unknown) =>
  error instanceof IntegrationError ? error.code : "sync_failed";

/**
 * Pulls one connection's changes. Only for trusted callers (other use cases,
 * cron). Failures are stored on the connection as codes, never thrown.
 */
export async function syncConnection(
  ownerId: UserId,
  connectionId: CalendarConnectionId,
  deps: SyncDeps,
  now: Instant,
): Promise<{ changed: boolean }> {
  const connection = (await deps.connections.list(ownerId)).find((c) => c.id === connectionId);
  if (!connection) return { changed: false };
  if (!(await deps.connections.tryStartSync(ownerId, connectionId, now, LEASE_SECONDS))) {
    return { changed: false };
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
    return { changed: result.changed };
  } catch (error) {
    const code = errorCode(error);
    const status = code === "google_reauth" ? "needs_reauth" : "error";
    await deps.connections.finishSync(ownerId, connectionId, { ok: false, code, status });
    return { changed: false };
  }
}

type RunResult = { changed: boolean; failure: string | null };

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
  const sources = (await deps.sources.list(ownerId, connection.id)).filter((s) => s.included);

  let changed = false;
  let failure: string | null = null;
  for (const source of sources) {
    try {
      const count = await syncGoogleSource(
        source,
        accessToken,
        source.timeZone ?? profileZone,
        deps,
        now,
      );
      changed ||= count > 0;
    } catch (error) {
      const code = errorCode(error);
      if (code === "google_reauth") throw error;
      failure ??= code;
    }
  }
  return { changed, failure };
}

async function syncGoogleSource(
  source: CalendarSource,
  accessToken: string,
  zone: TimeZoneId,
  deps: SyncDeps,
  now: Instant,
): Promise<number> {
  const { ownerId } = source;
  const window = {
    timeMin: shiftDays(now, -WINDOW_BACK_DAYS),
    timeMax: shiftDays(now, WINDOW_AHEAD_DAYS),
  };
  const list = (query: { syncToken: string } | typeof window) =>
    deps.google.listEvents(accessToken, source.externalId, query);

  let page;
  const token = source.syncToken;
  let windowPull = token === null;
  try {
    page = await list(token === null ? window : { syncToken: token });
  } catch (error) {
    // A 410: the token is gone, so re-pull the window; upserts by external id keep it duplicate-free.
    if (errorCode(error) !== "google_sync_token_expired" || token === null) throw error;
    await deps.sources.update(ownerId, source.id, { syncToken: null });
    page = await list(window);
    windowPull = true;
  }

  const upserts: SyncedEventDraft[] = [];
  const cancels: string[] = [];
  for (const raw of page.items) {
    const mapped = mapGoogleEvent(raw, zone);
    if (mapped.kind === "upsert") upserts.push(mapped.draft);
    if (mapped.kind === "cancel") cancels.push(mapped.externalId);
  }
  let count =
    (await deps.items.upsertEvents(ownerId, source, upserts, now)) +
    (await deps.items.cancelEvents(ownerId, source.id, cancels, now));
  // A window pull lists every live event in the window, so anything else stored there was
  // deleted at Google (e.g. while a dead token hid the deletion). Skipped ids still exist.
  if (windowPull) {
    count += await deps.items.deleteEventsMissingInRange(
      ownerId,
      source.id,
      page.items.flatMap(rawId),
      { start: window.timeMin, end: window.timeMax },
    );
  }
  await deps.sources.update(ownerId, source.id, {
    syncToken: page.nextSyncToken,
    lastSyncedAt: now,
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
  const events: SyncedEventDraft[] = [];
  for (const item of feed.items) {
    const mapped = canvasItemToDraft(item, viewerZone);
    if (mapped.kind === "task") tasks.push(mapped.draft);
    else events.push(mapped.draft);
  }
  const count =
    (await deps.items.upsertTasks(ownerId, source, tasks, now)) +
    (await deps.items.upsertEvents(ownerId, source, events, now)) +
    (await deps.items.deleteUpcomingMissing(
      ownerId,
      source.id,
      feed.items.map((item) => item.uid),
      now,
    ));
  await deps.sources.update(ownerId, source.id, { etag: feed.etag, lastSyncedAt: now });
  return { changed: count > 0, failure: null };
}

/** Syncs the actor's connections that are stale and don't need reconnecting. */
export function syncIfStale(actor: Actor | null, deps: SyncDeps, now: Instant) {
  return syncEach(actor, deps, now, (c) => isStale(c.lastSyncedAt, now));
}

/** Syncs all the actor's connections that don't need reconnecting, fresh or not. */
export function syncNow(actor: Actor | null, deps: SyncDeps, now: Instant) {
  return syncEach(actor, deps, now, () => true);
}

async function syncEach(
  actor: Actor | null,
  deps: SyncDeps,
  now: Instant,
  due: (connection: Connection) => boolean,
): Promise<{ changed: boolean }> {
  const { userId } = requireActor(actor);
  const connections = (await deps.connections.list(userId)).filter(
    (c) => c.status !== "needs_reauth" && due(c),
  );
  // allSettled: one connection's storage failure must not hide another's changes.
  const results = await Promise.allSettled(
    connections.map((c) => syncConnection(userId, c.id, deps, now)),
  );
  return { changed: results.some((r) => r.status === "fulfilled" && r.value.changed) };
}

async function zoneOf(ownerId: UserId, deps: Pick<SyncDeps, "profiles">): Promise<TimeZoneId> {
  const profile = await deps.profiles.get(ownerId);
  if (profile === null) throw new DomainError("not_found", "Profile not found");
  return profile.timeZone;
}

const shiftDays = (at: Instant, days: number): Instant =>
  InstantSchema.parse(new Date(Date.parse(at) + days * DAY_MS).toISOString());

/** The Google event id of a raw item, whatever the mapper made of it. */
function rawId(raw: unknown): string[] {
  const id = typeof raw === "object" && raw !== null ? (raw as { id?: unknown }).id : undefined;
  return typeof id === "string" ? [id] : [];
}
