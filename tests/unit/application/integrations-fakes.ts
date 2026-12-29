import { vi } from "vitest";
import type { SeriesWrite } from "@/modules/events/domain/series-edit";
import type {
  CalendarSourceInput,
  CalendarSourcePatch,
  CalendarSourceRepository,
  CanvasFeedClient,
  ConnectionRepository,
  EventRepository,
  GoogleCalendar,
  GoogleCalendarClient,
  ImportKey,
  ImportRecord,
  ImportRepository,
  ImportWrite,
  SecretStore,
  SyncOutcome,
  SyncedItemRepository,
} from "@/modules/integrations/application/ports";
import type {
  CalendarSource,
  CanvasIcalItem,
  Connection,
  Provider,
  SyncedTaskDraft,
} from "@/modules/integrations/domain";
import type {
  EventEditRepository,
  OwnedEvent,
  StoredFields,
} from "@/modules/events/application/ports";
import type { RestorableEvent } from "@/modules/events/domain";
import { eventInstantRange } from "@/modules/events/domain/event";
import type { EventOrigin, NewEvent, StoredEvent } from "@/modules/events/domain/stored-event";
import {
  DomainError,
  type CalendarConnectionId,
  type CalendarSourceId,
  type EventId,
  type Instant,
  type InstantRange,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { makeTask } from "../fixtures";
import type {
  AreaExampleRepository,
  AreaUpdate,
  TextEmbedder,
} from "@/modules/area-guess/application/ports";
import type { AreaExample } from "@/modules/area-guess/domain";
import { FakeLifeAreaRepository, FakePeopleRepository, FakeProfileRepository, NOW } from "./fakes";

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

/** `upcoming` mirrors the adapter's rule: due at or after `now`. */
function upcoming(due: SyncedTaskDraft["due"], now: Instant) {
  if (!due) return false;
  return due.kind === "instant"
    ? Date.parse(due.at) >= Date.parse(now)
    : due.date >= now.slice(0, 10);
}

export class FakeSyncedItemRepository implements SyncedItemRepository {
  tasks: Owned<Task>[] = [];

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
          ...makeTask({
            ...draft,
            id: uuid<TaskId>(),
            source: "canvas",
            calendarSourceId: source.id,
          }),
          ownerId,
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
    const before = this.tasks.length;
    this.tasks = this.tasks.filter(
      (t) =>
        !(
          t.ownerId === ownerId &&
          t.calendarSourceId === sourceId &&
          !keepExternalIds.includes(t.externalId ?? "") &&
          upcoming(t.due, now)
        ),
    );
    return before - this.tasks.length;
  }

  async deleteBySource(ownerId: UserId, sourceId: CalendarSourceId) {
    this.tasks = this.tasks.filter(
      (t) => !(t.ownerId === ownerId && t.calendarSourceId === sourceId),
    );
  }

  // shortcut: ignores the range; buildCalendar places items on days anyway.
  async listRange(ownerId: UserId, _range: InstantRange) {
    return this.listAll(ownerId);
  }

  async listByIds(ownerId: UserId, ids: readonly TaskId[]) {
    return this.tasks.filter((t) => t.ownerId === ownerId && ids.includes(t.id));
  }

  async listAll(ownerId: UserId) {
    return { tasks: this.tasks.filter((t) => t.ownerId === ownerId) };
  }
}

type ImportRow = Owned<ImportRecord> & {
  calendarSourceId: CalendarSourceId | null;
  calendarName: string;
};

/** Mirrors `import_events`: replace, drop already-seen keys, insert, record. */
export class FakeImportRepository implements ImportRepository {
  rows: ImportRow[] = [];
  commits: Array<{ events: NewEvent[]; imports: ImportWrite[]; replace: EventId[] }> = [];
  /** The database's clock: `imported_at`, `created_at` and `updated_at`. */
  clock: Instant = NOW;

  constructor(private readonly events: FakeEventRepository) {}

  async seen(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    externalIds: string[],
  ) {
    return new Map(
      this.rows
        .filter(
          (r) =>
            r.ownerId === ownerId &&
            r.provider === calendar.provider &&
            r.calendarExternalId === calendar.calendarExternalId &&
            externalIds.includes(r.externalId),
        )
        .map((r): [string, ImportRecord] => [r.externalId, r]),
    );
  }

  async seenIcalUids(ownerId: UserId, icalUids: string[], exceptCalendarExternalId: string) {
    return new Set(
      this.rows
        .filter(
          (r) =>
            r.ownerId === ownerId &&
            r.calendarExternalId !== exceptCalendarExternalId &&
            r.icalUid !== null &&
            icalUids.includes(r.icalUid),
        )
        .map((r) => r.icalUid!),
    );
  }

  async commit(
    ownerId: UserId,
    batch: { events: NewEvent[]; imports: ImportWrite[]; replace: EventId[] },
  ) {
    this.commits.push(batch);
    for (const id of batch.replace) {
      const event = this.events.rows.find((e) => e.ownerId === ownerId && e.id === id);
      const canvas = this.rows.some(
        (r) => r.ownerId === ownerId && r.eventId === id && r.provider === "canvas",
      );
      if (event && canvas && event.updatedAt === event.createdAt) this.events.delete(ownerId, id);
    }
    const isSeen = (w: ImportWrite) =>
      this.rows.some(
        (r) =>
          r.ownerId === ownerId &&
          r.provider === w.provider &&
          r.calendarExternalId === w.calendarExternalId &&
          r.externalId === w.externalId,
      );
    const dropped = new Set(batch.imports.filter(isSeen).flatMap((w) => w.eventId ?? []));
    // An exception for an original start its stored series already has.
    for (const e of batch.events) {
      const taken = this.events.rows.some(
        (x) =>
          x.ownerId === ownerId &&
          e.recurringEventId !== null &&
          x.recurringEventId === e.recurringEventId &&
          x.originalStart === e.originalStart,
      );
      if (taken) dropped.add(e.id);
    }
    const inserted = batch.events.filter(
      (e) =>
        !dropped.has(e.id) && !(e.recurringEventId !== null && dropped.has(e.recurringEventId)),
    );
    for (const event of inserted) {
      this.events.rows.push({
        ...event,
        ownerId,
        createdAt: this.clock,
        updatedAt: this.clock,
      });
    }
    for (const write of batch.imports.filter((w) => !isSeen(w))) {
      const eventId = write.eventId !== null && !dropped.has(write.eventId) ? write.eventId : null;
      this.rows.push({ ...write, eventId, ownerId, importedAt: this.clock });
    }
    return inserted.length;
  }

  async listAll(ownerId: UserId) {
    return this.rows
      .filter((r) => r.ownerId === ownerId)
      .map(({ ownerId: _owner, calendarSourceId: _source, ...record }) => record);
  }

  async relinkSource(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    calendarSourceId: CalendarSourceId,
  ) {
    for (const row of this.rows) {
      if (
        row.ownerId === ownerId &&
        row.provider === calendar.provider &&
        row.calendarExternalId === calendar.calendarExternalId &&
        row.calendarSourceId === null
      ) {
        row.calendarSourceId = calendarSourceId;
      }
    }
  }
}

export class FakeEventRepository implements EventRepository, EventEditRepository {
  rows: Owned<StoredEvent>[] = [];
  /** Import ids passed to `restore`, in order. */
  restored: (string | null)[] = [];
  imports: FakeImportRepository | null = null;
  setAreasCalls: AreaUpdate[][] = [];
  private lastWrite = 0;

  /** Deletes like the database: its exceptions cascade, its imports rows keep a null event. */
  delete(ownerId: UserId, id: EventId) {
    this.rows = this.rows.filter(
      (e) => !(e.ownerId === ownerId && (e.id === id || e.recurringEventId === id)),
    );
    for (const row of this.imports?.rows ?? []) {
      if (row.ownerId === ownerId && row.eventId === id) row.eventId = null;
    }
  }

  async listRange(ownerId: UserId, range: InstantRange) {
    const mine = this.rows.filter((e) => e.ownerId === ownerId);
    const withOrigin = (event: Owned<StoredEvent>) => {
      const row = this.imports?.rows.find((r) => r.ownerId === ownerId && r.eventId === event.id);
      const origin: EventOrigin | null = row
        ? {
            provider: row.provider,
            calendarName: row.calendarName,
            calendarSourceId: row.calendarSourceId,
          }
        : null;
      return { ...event, origin };
    };
    // shortcut: all-day events count as UTC days; the adapter widens and the caller trims.
    const span = (e: StoredEvent) => {
      const { start, end } = eventInstantRange(e.timing, "UTC" as TimeZoneId);
      return { start: Date.parse(start), end: Date.parse(end) };
    };
    const [from, to] = [Date.parse(range.start), Date.parse(range.end)];
    const events = mine.filter((e) => {
      const s = span(e);
      return e.rule === null && s.start < to && s.end > from;
    });
    const series = mine.filter((e) => e.rule !== null && span(e).start < to);
    const seriesIds = new Set(series.map((s) => s.id));
    return {
      events: events.map(withOrigin),
      series: series.map(withOrigin),
      exceptionKeys: mine.flatMap((e) =>
        e.recurringEventId !== null && seriesIds.has(e.recurringEventId) && e.originalStart
          ? [{ recurringEventId: e.recurringEventId, originalStart: e.originalStart }]
          : [],
      ),
    };
  }

  async listAll(ownerId: UserId) {
    return this.rows.filter((e) => e.ownerId === ownerId);
  }

  async listAutoArea(ownerId: UserId, calendarSourceId: CalendarSourceId) {
    const ids = new Set(
      (this.imports?.rows ?? [])
        .filter((r) => r.ownerId === ownerId && r.calendarSourceId === calendarSourceId)
        .flatMap((r) => r.eventId ?? []),
    );
    return this.rows
      .filter((e) => e.ownerId === ownerId && ids.has(e.id) && !e.areaSetByUser)
      .map(({ id, title, lifeAreaId }) => ({ id, title, lifeAreaId }));
  }

  async setAreas(ownerId: UserId, updates: readonly AreaUpdate[]) {
    this.setAreasCalls.push([...updates]);
    for (const { id, lifeAreaId, alsoLifeAreaIds, guess } of updates) {
      const event = this.rows.find((e) => e.ownerId === ownerId && e.id === id);
      if (event && !event.areaSetByUser) {
        Object.assign(event, { lifeAreaId, alsoLifeAreaIds, areaGuess: guess });
      }
    }
  }

  async listGuessable(
    ownerId: UserId,
    page: { unsortedOnly: boolean; after: EventId | null; limit: number },
  ) {
    return this.rows
      .filter(
        (e) =>
          e.ownerId === ownerId &&
          !e.areaSetByUser &&
          e.taskId === null &&
          (!page.unsortedOnly || e.areaGuess === null) &&
          (page.after === null || e.id > page.after),
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, page.limit)
      .map(({ id, title }) => ({ id, title }));
  }

  async originsOf(ownerId: UserId, ids: readonly EventId[]) {
    const out = new Map<EventId, EventOrigin>();
    for (const r of this.imports?.rows ?? []) {
      if (r.ownerId !== ownerId || !r.eventId || !ids.includes(r.eventId)) continue;
      out.set(r.eventId, {
        provider: r.provider,
        calendarName: r.calendarName,
        calendarSourceId: r.calendarSourceId,
      });
    }
    return out;
  }

  newId() {
    return uuid<EventId>();
  }

  async get(id: EventId): Promise<OwnedEvent | null> {
    return this.rows.find((e) => e.id === id) ?? null;
  }

  async findException(ownerId: UserId, seriesId: EventId, originalStart: Instant | LocalDate) {
    const found = this.rows.find(
      (e) =>
        e.ownerId === ownerId &&
        e.recurringEventId === seriesId &&
        e.originalStart === originalStart,
    );
    return found ?? null;
  }

  async insert(ownerId: UserId, event: NewEvent) {
    this.rows.push({ ...event, ownerId, createdAt: NOW, updatedAt: NOW });
  }

  async update(ownerId: UserId, id: EventId, fields: StoredFields) {
    this.patch(this.owned(ownerId, id), fields, this.now());
  }

  async remove(ownerId: UserId, id: EventId) {
    this.owned(ownerId, id);
    this.delete(ownerId, id);
  }

  /** The fake's import id is the row's key. */
  async importIdOf(ownerId: UserId, eventId: EventId) {
    const row = this.imports?.rows.find((r) => r.ownerId === ownerId && r.eventId === eventId);
    return row ? importKey(row) : null;
  }

  async seriesExceptions(ownerId: UserId, seriesId: EventId) {
    return this.rows.filter((e) => e.ownerId === ownerId && e.recurringEventId === seriesId);
  }

  async importIdsOf(ownerId: UserId, eventIds: readonly EventId[]) {
    const out = new Map<EventId, string[]>();
    for (const row of this.imports?.rows ?? []) {
      if (row.ownerId !== ownerId || !row.eventId || !eventIds.includes(row.eventId)) continue;
      out.set(row.eventId, [...(out.get(row.eventId) ?? []), importKey(row)]);
    }
    return out;
  }

  /** In list order, all or nothing, like `apply_series_edit`. */
  async applySeriesWrites(ownerId: UserId, writes: readonly SeriesWrite[]) {
    const rows = structuredClone(this.rows);
    const links = (this.imports?.rows ?? []).map((r) => [r, r.eventId] as const);
    try {
      const now = this.now(); // one transaction, one now()
      for (const write of writes) this.applyWrite(ownerId, write, now);
    } catch (error) {
      this.rows = rows;
      for (const [r, eventId] of links) r.eventId = eventId;
      throw error;
    }
  }

  private applyWrite(ownerId: UserId, write: SeriesWrite, now: number) {
    if (write.op === "update") return this.patch(this.owned(ownerId, write.id), write.fields, now);
    if (write.op === "delete") {
      this.owned(ownerId, write.id);
      return this.delete(ownerId, write.id);
    }
    const { createdAt, ...row } = write.row;
    if (this.rows.some((e) => e.id === row.id)) throw new Error("duplicate event id");
    // Inserted rows count as edited: created_at is kept for Undo, always before updated_at.
    const kept = createdAt !== undefined && Date.parse(createdAt) < now;
    this.rows.push({
      ...row,
      ownerId,
      createdAt: kept ? createdAt : iso(now - 1),
      updatedAt: iso(now),
    });
    const importIds = write.importIds ?? [];
    for (const r of this.imports?.rows ?? []) {
      if (r.ownerId === ownerId && !r.eventId && importIds.includes(importKey(r))) {
        r.eventId = row.id;
      }
    }
  }

  /**
   * Like the updated_at trigger: a write that changes a stored value moves updatedAt on, unless
   * only the area columns change (an area answer isn't an edit).
   */
  private patch(row: Owned<StoredEvent>, fields: object, now: number) {
    const changed = Object.entries(fields).some(
      ([key, value]) =>
        !AREA_KEYS.has(key) &&
        JSON.stringify(row[key as keyof StoredEvent]) !== JSON.stringify(value),
    );
    Object.assign(row, fields);
    if (changed) row.updatedAt = iso(now);
  }

  /** The database's now(): the clock, but always after every earlier write. */
  private now() {
    const clock = Date.parse(this.imports?.clock ?? NOW);
    const stored = this.rows.map((e) => Date.parse(e.updatedAt) + 1);
    this.lastWrite = Math.max(clock, this.lastWrite + 1, ...stored);
    return this.lastWrite;
  }

  async restore(ownerId: UserId, event: RestorableEvent, importId: string | null) {
    this.restored.push(importId);
    this.rows.push({
      ...event,
      ownerId,
      rule: null,
      recurringEventId: null,
      originalStart: null,
      updatedAt: this.imports?.clock ?? NOW,
    });
    const row = this.imports?.rows.find((r) => r.ownerId === ownerId && importKey(r) === importId);
    if (row) row.eventId = event.id;
  }

  private owned(ownerId: UserId, id: EventId) {
    const row = this.rows.find((e) => e.ownerId === ownerId && e.id === id);
    if (!row) throw new DomainError("not_found", "Event not found");
    return row;
  }
}

const iso = (ms: number) => new Date(ms).toISOString() as Instant;
const AREA_KEYS = new Set(["lifeAreaId", "alsoLifeAreaIds", "areaGuess", "areaSetByUser"]);
const importKey = (r: ImportKey) => `${r.provider}:${r.calendarExternalId}:${r.externalId}`;

/** Stores one imported one-off, as a sync would have. */
export async function seedImported(
  deps: FakeIntegrationDeps,
  source: CalendarSource,
  externalId: string,
  event: Partial<NewEvent> = {},
): Promise<EventId> {
  const id = deps.events.newId();
  await deps.imports.commit(source.ownerId, {
    events: [
      {
        id,
        timing: {
          kind: "timed",
          start: "2026-12-06T15:00:00.000Z" as Instant,
          end: "2026-12-06T16:00:00.000Z" as Instant,
          timeZone: "UTC" as TimeZoneId,
        },
        title: "Lecture",
        notes: null,
        location: null,
        meetingLink: null,
        busy: true,
        cancelled: false,
        lifeAreaId: null,
        alsoLifeAreaIds: [],
        areaGuess: null,
        areaSetByUser: false,
        taskId: null,
        rule: null,
        recurringEventId: null,
        originalStart: null,
        ...event,
      },
    ],
    imports: [
      {
        provider: source.externalId === "feed" ? "canvas" : "google",
        calendarExternalId: source.externalId,
        externalId,
        icalUid: null,
        calendarSourceId: source.id,
        calendarName: source.name,
        eventId: id,
      },
    ],
    replace: [],
  });
  return id;
}

type EventsPage = { items: unknown[]; nextSyncToken: string };

/** Replays scripted pages (or errors) per calendar, in order. */
export class FakeGoogleClient implements GoogleCalendarClient {
  calendars: GoogleCalendar[] = [];
  pages = new Map<string, Array<EventsPage | Error>>();
  listEventsCalls: Array<{ calendarId: string; query: unknown }> = [];
  /** Scripted `events.instances` answers per series id, in order. */
  instances = new Map<string, unknown[][]>();
  listInstancesCalls: Array<{ calendarId: string; eventId: string; window: unknown }> = [];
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

  async listInstances(
    _accessToken: string,
    calendarId: string,
    eventId: string,
    window: { timeMin: Instant; timeMax: Instant },
  ) {
    this.listInstancesCalls.push({ calendarId, eventId, window });
    const next = this.instances.get(eventId)?.shift();
    if (!next) throw new Error(`no scripted instances for ${eventId}`);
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

/**
 * Hand-set vectors by text; any other text gets a zero vector (no meaning). `down` makes every
 * call reject as the real adapter does without its model.
 */
export class FakeEmbedder implements TextEmbedder {
  vectors = new Map<string, number[]>();
  calls: string[][] = [];
  down = false;

  async embed(texts: readonly string[]) {
    this.calls.push([...texts]);
    if (this.down) throw new DomainError("unavailable", "no model");
    return texts.map((t) => this.vectors.get(t) ?? [0, 0, 0]);
  }
}

/** Newest first, one per title, like the table's primary key and `updated_at` order. */
export class FakeAreaExampleRepository implements AreaExampleRepository {
  rows: Array<AreaExample & { ownerId: UserId }> = [];

  async list(userId: UserId) {
    return this.rows.filter((r) => r.ownerId === userId).map(({ ownerId: _o, ...e }) => e);
  }

  async upsert(userId: UserId, example: AreaExample) {
    this.rows = [
      { ...example, ownerId: userId },
      ...this.rows.filter((r) => !(r.ownerId === userId && r.title === example.title)),
    ];
  }

  async listAll(userId: UserId) {
    return (await this.list(userId)).map(({ vector: _v, ...e }) => e);
  }
}

/** Every integration port, wired so deleting a connection cascades like the database. */
export function makeIntegrationDeps() {
  const events = new FakeEventRepository();
  const imports = new FakeImportRepository(events);
  events.imports = imports;
  const deps = {
    connections: new FakeConnectionRepository(),
    secrets: new FakeSecretStore(),
    sources: new FakeCalendarSourceRepository(),
    items: new FakeSyncedItemRepository(),
    events,
    imports,
    google: new FakeGoogleClient(),
    canvas: new FakeCanvasClient(),
    areas: new FakeLifeAreaRepository(),
    profiles: new FakeProfileRepository(),
    embedder: new FakeEmbedder(),
    examples: new FakeAreaExampleRepository(),
    people: new FakePeopleRepository(),
    warn: vi.fn<(event: string, fields: { code: string }) => void>(),
  };
  deps.connections.onDelete = (ownerId, connectionId) => {
    deps.secrets.values.delete(`${ownerId}:${connectionId}`);
    const gone = deps.sources.rows.filter(
      (s) => s.ownerId === ownerId && s.connectionId === connectionId,
    );
    deps.sources.rows = deps.sources.rows.filter((s) => !gone.includes(s));
    for (const source of gone) {
      void deps.items.deleteBySource(ownerId, source.id);
      // imports.calendar_source_id is `on delete set null`; events and imports rows stay.
      for (const row of deps.imports.rows) {
        if (row.ownerId === ownerId && row.calendarSourceId === source.id) {
          row.calendarSourceId = null;
        }
      }
    }
  };
  return deps;
}

export type FakeIntegrationDeps = ReturnType<typeof makeIntegrationDeps>;
