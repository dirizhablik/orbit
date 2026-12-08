import type {
  CalendarSourceInput,
  CalendarSourcePatch,
  CalendarSourceRepository,
  CanvasFeedClient,
  ConnectionRepository,
  GoogleCalendar,
  GoogleCalendarClient,
  SecretStore,
  SyncOutcome,
  SyncedItemRepository,
} from "@/modules/integrations/application/ports";
import type {
  CalendarSource,
  CanvasIcalItem,
  Connection,
  Provider,
  StoredEvent,
  StoredTask,
  SyncedEventDraft,
  SyncedTaskDraft,
} from "@/modules/integrations/domain";
import type {
  CalendarConnectionId,
  CalendarSourceId,
  EventId,
  Instant,
  InstantRange,
  TaskId,
  UserId,
} from "@/modules/shared/domain";
import { FakeLifeAreaRepository, FakeProfileRepository } from "./fakes";

const uuid = <T>() => crypto.randomUUID() as T;

export class FakeConnectionRepository implements ConnectionRepository {
  rows: Connection[] = [];
  onDelete: (ownerId: UserId, connectionId: CalendarConnectionId) => void = () => {};

  async list(ownerId: UserId) {
    return this.rows.filter((c) => c.ownerId === ownerId);
  }

  async get(ownerId: UserId, provider: Provider) {
    return this.rows.find((c) => c.ownerId === ownerId && c.provider === provider) ?? null;
  }

  async upsert(ownerId: UserId, provider: Provider, accountLabel: string | null, _now: Instant) {
    const existing = await this.get(ownerId, provider);
    if (existing) {
      Object.assign(existing, { accountLabel, status: "active", lastErrorCode: null });
      return { ...existing };
    }
    const row: Connection = {
      id: uuid<CalendarConnectionId>(),
      ownerId,
      provider,
      status: "active",
      accountLabel,
      lastSyncedAt: null,
      lastErrorCode: null,
      syncStartedAt: null,
    };
    this.rows.push(row);
    return { ...row };
  }

  async tryStartSync(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    now: Instant,
    leaseSeconds: number,
  ) {
    const row = this.find(ownerId, connectionId);
    if (!row) return false;
    const held =
      row.syncStartedAt !== null &&
      Date.parse(now) - Date.parse(row.syncStartedAt) < leaseSeconds * 1000;
    if (held) return false;
    row.syncStartedAt = now;
    return true;
  }

  async finishSync(ownerId: UserId, connectionId: CalendarConnectionId, outcome: SyncOutcome) {
    const row = this.find(ownerId, connectionId);
    if (!row) return;
    row.syncStartedAt = null;
    if (outcome.ok)
      Object.assign(row, { lastSyncedAt: outcome.at, status: "active", lastErrorCode: null });
    else Object.assign(row, { status: outcome.status, lastErrorCode: outcome.code });
  }

  async delete(ownerId: UserId, connectionId: CalendarConnectionId) {
    this.rows = this.rows.filter((c) => !(c.ownerId === ownerId && c.id === connectionId));
    this.onDelete(ownerId, connectionId);
  }

  private find(ownerId: UserId, connectionId: CalendarConnectionId) {
    return this.rows.find((c) => c.ownerId === ownerId && c.id === connectionId);
  }
}

export class FakeSecretStore implements SecretStore {
  values = new Map<string, string>();

  async put(ownerId: UserId, connectionId: CalendarConnectionId, plaintext: string) {
    this.values.set(`${ownerId}:${connectionId}`, plaintext);
  }

  async get(ownerId: UserId, connectionId: CalendarConnectionId) {
    return this.values.get(`${ownerId}:${connectionId}`) ?? null;
  }
}

export class FakeCalendarSourceRepository implements CalendarSourceRepository {
  rows: CalendarSource[] = [];

  async list(ownerId: UserId, connectionId?: CalendarConnectionId) {
    return this.rows
      .filter((s) => s.ownerId === ownerId && (!connectionId || s.connectionId === connectionId))
      .map((s) => ({ ...s }));
  }

  async upsertMany(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    sources: CalendarSourceInput[],
  ) {
    for (const input of sources) {
      const existing = this.rows.find(
        (s) =>
          s.ownerId === ownerId &&
          s.connectionId === connectionId &&
          s.externalId === input.externalId,
      );
      if (existing) Object.assign(existing, input);
      else
        this.rows.push({
          ...input,
          id: uuid<CalendarSourceId>(),
          ownerId,
          connectionId,
          syncToken: null,
          etag: null,
          lastSyncedAt: null,
          windowPulledAt: null,
        });
    }
  }

  async update(ownerId: UserId, sourceId: CalendarSourceId, patch: CalendarSourcePatch) {
    const row = this.rows.find((s) => s.ownerId === ownerId && s.id === sourceId);
    if (row) Object.assign(row, patch);
  }
}

type Owned<T> = T & { ownerId: UserId };

/** `upcoming` mirrors the adapter's rule: starts (or is due) at or after `now`. */
function upcoming(
  item: { timing?: SyncedEventDraft["timing"]; due?: SyncedTaskDraft["due"] },
  now: Instant,
) {
  const today = now.slice(0, 10);
  if (item.timing) {
    return item.timing.kind === "timed"
      ? Date.parse(item.timing.start) >= Date.parse(now)
      : item.timing.startDate >= today;
  }
  if (!item.due) return false;
  return item.due.kind === "instant"
    ? Date.parse(item.due.at) >= Date.parse(now)
    : item.due.date >= today;
}

export class FakeSyncedItemRepository implements SyncedItemRepository {
  events: Owned<StoredEvent>[] = [];
  tasks: Owned<StoredTask>[] = [];

  async upsertEvents(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedEventDraft[],
    _now: Instant,
  ) {
    for (const draft of drafts) {
      const existing = this.events.find(
        (e) =>
          e.ownerId === ownerId &&
          e.calendarSourceId === source.id &&
          e.externalId === draft.externalId,
      );
      if (existing) Object.assign(existing, draft);
      else
        this.events.push({
          ...draft,
          id: uuid<EventId>(),
          ownerId,
          calendarSourceId: source.id,
          source: source.externalId === "feed" ? "canvas" : "google",
        });
    }
    return drafts.length;
  }

  async cancelEvents(ownerId: UserId, sourceId: CalendarSourceId, externalIds: string[]) {
    const hits = this.events.filter(
      (e) =>
        e.ownerId === ownerId &&
        e.calendarSourceId === sourceId &&
        externalIds.includes(e.externalId),
    );
    hits.forEach((e) => (e.cancelled = true));
    return hits.length;
  }

  async upsertTasks(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedTaskDraft[],
    _now: Instant,
  ) {
    for (const draft of drafts) {
      const existing = this.tasks.find(
        (t) =>
          t.ownerId === ownerId &&
          t.calendarSourceId === source.id &&
          t.externalId === draft.externalId,
      );
      if (existing) Object.assign(existing, draft);
      else
        this.tasks.push({
          ...draft,
          id: uuid<TaskId>(),
          ownerId,
          calendarSourceId: source.id,
          status: "todo",
        });
    }
    return drafts.length;
  }

  async deleteUpcomingMissing(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    now: Instant,
  ) {
    const doomed = (item: Owned<StoredEvent> | Owned<StoredTask>) =>
      item.ownerId === ownerId &&
      item.calendarSourceId === sourceId &&
      !keepExternalIds.includes(item.externalId) &&
      upcoming(item, now);
    const before = this.events.length + this.tasks.length;
    this.events = this.events.filter((e) => !doomed(e));
    this.tasks = this.tasks.filter((t) => !doomed(t));
    return before - this.events.length - this.tasks.length;
  }

  async deleteEventsMissingInRange(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    range: InstantRange,
  ) {
    const [start, end] = [Date.parse(range.start), Date.parse(range.end)];
    // shortcut: all-day events count as UTC days; the adapter uses the real rule.
    const span = ({ timing: t }: StoredEvent): [number, number] =>
      t.kind === "timed"
        ? [Date.parse(t.start), Date.parse(t.end)]
        : [Date.parse(t.startDate), Date.parse(t.endDate)];
    const doomed = (e: Owned<StoredEvent>) => {
      const [s, f] = span(e);
      return (
        e.ownerId === ownerId &&
        e.calendarSourceId === sourceId &&
        !keepExternalIds.includes(e.externalId) &&
        s < end &&
        f > start
      );
    };
    const before = this.events.length;
    this.events = this.events.filter((e) => !doomed(e));
    return before - this.events.length;
  }

  async deleteBySource(ownerId: UserId, sourceId: CalendarSourceId) {
    const keep = (item: Owned<{ calendarSourceId: CalendarSourceId }>) =>
      !(item.ownerId === ownerId && item.calendarSourceId === sourceId);
    this.events = this.events.filter(keep);
    this.tasks = this.tasks.filter(keep);
  }

  // shortcut: ignores the range; buildCalendar places items on days anyway.
  async listRange(ownerId: UserId, _range: InstantRange) {
    return this.listAll(ownerId);
  }

  async listAll(ownerId: UserId) {
    return {
      events: this.events.filter((e) => e.ownerId === ownerId),
      tasks: this.tasks.filter((t) => t.ownerId === ownerId),
    };
  }
}

type EventsPage = { items: unknown[]; nextSyncToken: string };

/** Replays scripted pages (or errors) per calendar, in order. */
export class FakeGoogleClient implements GoogleCalendarClient {
  calendars: GoogleCalendar[] = [];
  pages = new Map<string, Array<EventsPage | Error>>();
  listEventsCalls: Array<{ calendarId: string; query: unknown }> = [];
  revoked: string[] = [];
  refreshToken = "refresh-1";
  email: string | null = "sam@example.com";
  accessTokenError: Error | null = null;
  listCalendarsError: Error | null = null;
  revokeError: Error | null = null;

  async exchangeCode() {
    return { refreshToken: this.refreshToken, email: this.email };
  }

  async accessToken(refreshToken: string) {
    if (this.accessTokenError) throw this.accessTokenError;
    return `access-for-${refreshToken}`;
  }

  async listCalendars() {
    if (this.listCalendarsError) throw this.listCalendarsError;
    return this.calendars;
  }

  async listEvents(
    _accessToken: string,
    calendarId: string,
    query: { syncToken: string } | { timeMin: Instant; timeMax: Instant },
  ) {
    this.listEventsCalls.push({ calendarId, query });
    const next = this.pages.get(calendarId)?.shift();
    if (!next) throw new Error(`no scripted page for ${calendarId}`);
    if (next instanceof Error) throw next;
    return next;
  }

  async revoke(refreshToken: string) {
    if (this.revokeError) throw this.revokeError;
    this.revoked.push(refreshToken);
  }
}

type FeedResult =
  { status: "not_modified" } | { status: "ok"; etag: string | null; items: CanvasIcalItem[] };

export class FakeCanvasClient implements CanvasFeedClient {
  results: Array<FeedResult | Error> = [];
  calls: Array<{ url: string; etag: string | null }> = [];

  async fetch(url: URL, etag: string | null) {
    this.calls.push({ url: url.href, etag });
    const next = this.results.shift();
    if (!next) throw new Error("no scripted feed result");
    if (next instanceof Error) throw next;
    return next;
  }
}

/** Every integration port, wired so deleting a connection cascades like the database. */
export function makeIntegrationDeps() {
  const deps = {
    connections: new FakeConnectionRepository(),
    secrets: new FakeSecretStore(),
    sources: new FakeCalendarSourceRepository(),
    items: new FakeSyncedItemRepository(),
    google: new FakeGoogleClient(),
    canvas: new FakeCanvasClient(),
    areas: new FakeLifeAreaRepository(),
    profiles: new FakeProfileRepository(),
  };
  deps.connections.onDelete = (ownerId, connectionId) => {
    deps.secrets.values.delete(`${ownerId}:${connectionId}`);
    const gone = deps.sources.rows.filter(
      (s) => s.ownerId === ownerId && s.connectionId === connectionId,
    );
    deps.sources.rows = deps.sources.rows.filter((s) => !gone.includes(s));
    for (const source of gone) void deps.items.deleteBySource(ownerId, source.id);
  };
  return deps;
}

export type FakeIntegrationDeps = ReturnType<typeof makeIntegrationDeps>;
