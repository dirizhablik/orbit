import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  EventEditRepository,
  OwnedEvent,
  StoredFields,
} from "@/modules/events/application/ports";
import { extrasFor, type RestorableEvent } from "@/modules/events/domain/edit";
import type { SeriesWrite } from "@/modules/events/domain/series-edit";
import type { EventOrigin, NewEvent, StoredEvent } from "@/modules/events/domain/stored-event";
import type { AreaUpdate, GuessEventRepository } from "@/modules/area-guess/application/ports";
import type { EventRepository } from "@/modules/integrations/application/ports";
import { ProviderSchema } from "@/modules/integrations/domain";
import {
  CalendarSourceIdSchema,
  DomainError,
  EventIdSchema,
  InstantSchema,
  LocalDateSchema,
  type CalendarSourceId,
  type EventId,
  type Instant,
  type InstantRange,
  type LocalDate,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import {
  eventFromRow,
  instant,
  newEventToJson,
  restorableToJson,
  seriesWriteToJson,
  storedFieldsToRow,
  type EventRow,
} from "./mappers";
import { chunks, readAll } from "./synced-item-repository";

const DAY_MS = 86_400_000;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

/** Every events read that maps whole rows: the row and its extra areas. */
const EVENT_SELECT = "*, event_extra_areas(life_area_id)";

/** Error text carries the table, operation and Postgres code only, never row content. */
function failure(what: string, error: { code: string }) {
  return error.code === "23505"
    ? new DomainError("conflict", `${what} failed: ${error.code}`)
    : new DomainError("storage_failed", `${what} failed: ${error.code}`);
}
const owned = (row: EventRow): OwnedEvent => ({
  ...eventFromRow(row),
  ownerId: row.owner_id as UserId,
});

export class SupabaseEventRepository
  implements EventRepository, EventEditRepository, GuessEventRepository
{
  constructor(private readonly db: SupabaseClient<Database>) {}

  newId(): EventId {
    return EventIdSchema.parse(crypto.randomUUID());
  }

  /** Date-only rows use the range's UTC dates widened a day each side; the caller trims. */
  async listRange(ownerId: UserId, range: InstantRange) {
    const [lo, hi] = [addDays(range.start, -1), addDays(range.end, 1)];
    const [plain, seriesRows] = await Promise.all([
      readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select(EVENT_SELECT)
          .eq("owner_id", ownerId)
          .is("recurrence", null)
          .or(
            `and(start_at.lt."${range.end}",end_at.gt."${range.start}"),` +
              `and(start_date.lte.${hi},end_date.gt.${lo})`,
          )
          .order("id")
          .range(from, to),
      ),
      readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select(EVENT_SELECT)
          .eq("owner_id", ownerId)
          .not("recurrence", "is", null)
          .or(`start_at.lt."${range.end}",start_date.lte.${hi}`)
          .order("id")
          .range(from, to),
      ),
    ]);

    const exceptionKeys: { recurringEventId: EventId; originalStart: Instant | LocalDate }[] = [];
    for (const chunk of chunks(seriesRows.map((row) => row.id))) {
      const rows = await readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select("recurring_event_id, original_start_at, original_start_date")
          .eq("owner_id", ownerId)
          .in("recurring_event_id", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) {
        const start = row.original_start_at ?? row.original_start_date;
        if (row.recurring_event_id === null || start === null) continue;
        exceptionKeys.push({
          recurringEventId: EventIdSchema.parse(row.recurring_event_id),
          originalStart:
            row.original_start_at !== null
              ? InstantSchema.parse(instant(row.original_start_at))
              : LocalDateSchema.parse(start),
        });
      }
    }

    const origins = await this.originsOf(
      ownerId,
      [...plain, ...seriesRows].map((row) => row.id),
    );
    const withOrigin = (row: EventRow) => ({
      ...eventFromRow(row),
      origin: origins.get(row.id as EventId) ?? null,
    });
    return {
      events: plain.map(withOrigin),
      series: seriesRows.map(withOrigin),
      exceptionKeys,
    };
  }

  async listAll(ownerId: UserId): Promise<StoredEvent[]> {
    const rows = await readAll("events read", (from, to) =>
      this.db
        .from("events")
        .select(EVENT_SELECT)
        .eq("owner_id", ownerId)
        .order("id")
        .range(from, to),
    );
    return rows.map(eventFromRow);
  }

  async listAutoArea(ownerId: UserId, calendarSourceId: CalendarSourceId) {
    const imports = await readAll("imports read", (from, to) =>
      this.db
        .from("imports")
        .select("event_id")
        .eq("owner_id", ownerId)
        .eq("calendar_source_id", calendarSourceId)
        .not("event_id", "is", null)
        .order("id")
        .range(from, to),
    );
    const ids = [...new Set(imports.flatMap((row) => (row.event_id ? [row.event_id] : [])))];
    const out: Pick<StoredEvent, "id" | "title" | "lifeAreaId">[] = [];
    for (const chunk of chunks(ids)) {
      const rows = await readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select("id, title, life_area_id")
          .eq("owner_id", ownerId)
          .eq("area_set_by_user", false)
          .in("id", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) {
        out.push({
          id: EventIdSchema.parse(row.id),
          title: row.title,
          lifeAreaId: row.life_area_id as LifeAreaId | null,
        });
      }
    }
    return out;
  }

  /**
   * Auto-assignment: `area_set_by_user` stays false. One update per distinct result, not per event.
   * The extras go straight to the table, not through set_event_extras: the daily job's admin client
   * has no session. Only the rows just updated get them, never an event whose area the user set.
   */
  async setAreas(ownerId: UserId, updates: readonly AreaUpdate[]) {
    const byResult = new Map<string, { update: AreaUpdate; ids: EventId[] }>();
    for (const update of updates) {
      const key = JSON.stringify([update.lifeAreaId, update.alsoLifeAreaIds, update.guess]);
      const group = byResult.get(key) ?? { update, ids: [] };
      group.ids.push(update.id);
      byResult.set(key, group);
    }
    for (const { update, ids } of byResult.values()) {
      for (const chunk of chunks(ids)) {
        const { data, error } = await this.db
          .from("events")
          .update({ life_area_id: update.lifeAreaId, area_guess: update.guess })
          .eq("owner_id", ownerId)
          .eq("area_set_by_user", false)
          .in("id", chunk)
          .select("id");
        if (error) throw new DomainError("storage_failed", `events update failed: ${error.code}`);
        const updated = data.map((row) => row.id);
        if (updated.length === 0) continue;
        const cleared = await this.db
          .from("event_extra_areas")
          .delete()
          .eq("owner_id", ownerId)
          .in("event_id", updated);
        if (cleared.error) throw failure("event_extra_areas delete", cleared.error);
        const extras = extrasFor(update.lifeAreaId, update.alsoLifeAreaIds);
        const rows = updated.flatMap((event_id) =>
          extras.map((life_area_id) => ({ owner_id: ownerId, event_id, life_area_id })),
        );
        if (rows.length === 0) continue;
        const added = await this.db.from("event_extra_areas").insert(rows);
        if (added.error) throw failure("event_extra_areas insert", added.error);
      }
    }
  }

  async listGuessable(
    ownerId: UserId,
    page: { unsortedOnly: boolean; after: EventId | null; limit: number },
  ) {
    let query = this.db
      .from("events")
      .select("id, title")
      .eq("owner_id", ownerId)
      .eq("area_set_by_user", false)
      .is("task_id", null);
    if (page.unsortedOnly) query = query.is("area_guess", null);
    if (page.after !== null) query = query.gt("id", page.after);
    const { data, error } = await query.order("id").limit(page.limit);
    if (error) throw failure("events read", error);
    return data.map((row) => ({ id: EventIdSchema.parse(row.id), title: row.title }));
  }

  /** No owner filter: RLS scopes the read to the signed-in user, and callers check ownerId. */
  async get(id: EventId): Promise<OwnedEvent | null> {
    const { data, error } = await this.db
      .from("events")
      .select(EVENT_SELECT)
      .eq("id", id)
      .maybeSingle();
    if (error) throw failure("events read", error);
    return data && owned(data);
  }

  /** The column compares as timestamptz/date, so `…Z` and `…+00:00` match the same row. */
  async findException(ownerId: UserId, seriesId: EventId, originalStart: Instant | LocalDate) {
    const column = LocalDateSchema.safeParse(originalStart).success
      ? "original_start_date"
      : "original_start_at";
    const { data, error } = await this.db
      .from("events")
      .select(EVENT_SELECT)
      .eq("owner_id", ownerId)
      .eq("recurring_event_id", seriesId)
      .eq(column, originalStart)
      .maybeSingle();
    if (error) throw failure("events read", error);
    return data && owned(data);
  }

  /** The row, then its extras (an extra needs the row's main area). */
  async insert(ownerId: UserId, event: NewEvent) {
    const { extra_area_ids, ...row } = newEventToJson(event);
    const { error } = await this.db.from("events").insert({ ...row, owner_id: ownerId });
    if (error) throw failure("events insert", error);
    if (extra_area_ids.length > 0) await this.setExtras(event.id, extra_area_ids);
  }

  async update(ownerId: UserId, id: EventId, fields: StoredFields) {
    const { data, error } = await this.db
      .from("events")
      .update(storedFieldsToRow(fields))
      .eq("owner_id", ownerId)
      .eq("id", id)
      .select("id");
    if (error) throw failure("events update", error);
    if (data.length === 0) throw new DomainError("not_found", "Event not found");
    if (fields.alsoLifeAreaIds !== undefined) await this.setExtras(id, fields.alsoLifeAreaIds);
  }

  /**
   * Replaces the event's extras in one transaction. A failure leaves the old extras, minus a new
   * main area (a trigger drops it), so the row's areas stay valid.
   */
  private async setExtras(id: EventId, extras: readonly LifeAreaId[]) {
    const { error } = await this.db.rpc("set_event_extras", {
      p_event_ids: [id],
      p_area_ids: [...extras],
    });
    if (error) throw failure("set_event_extras", error);
  }

  async remove(ownerId: UserId, id: EventId) {
    const { data, error } = await this.db
      .from("events")
      .delete()
      .eq("owner_id", ownerId)
      .eq("id", id)
      .select("id");
    if (error) throw failure("events delete", error);
    if (data.length === 0) throw new DomainError("not_found", "Event not found");
  }

  async importIdOf(ownerId: UserId, eventId: EventId) {
    const { data, error } = await this.db
      .from("imports")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("event_id", eventId)
      .limit(1)
      .maybeSingle();
    if (error) throw failure("imports read", error);
    return data?.id ?? null;
  }

  /** restore_event takes the owner from the session (auth.uid()), never from an argument. */
  async restore(_ownerId: UserId, event: RestorableEvent, importId: string | null) {
    const { error } = await this.db.rpc("restore_event", {
      p_event: restorableToJson(event),
      // Generated Args have no nulls; null skips the re-link.
      p_import_id: importId as string,
    });
    if (error) throw failure("restore_event", error);
  }

  async seriesExceptions(ownerId: UserId, seriesId: EventId) {
    const rows = await readAll("events read", (from, to) =>
      this.db
        .from("events")
        .select(EVENT_SELECT)
        .eq("owner_id", ownerId)
        .eq("recurring_event_id", seriesId)
        .order("id")
        .range(from, to),
    );
    return rows.map(owned);
  }

  async importIdsOf(ownerId: UserId, eventIds: readonly EventId[]) {
    const out = new Map<EventId, string[]>();
    for (const chunk of chunks([...eventIds])) {
      const rows = await readAll("imports read", (from, to) =>
        this.db
          .from("imports")
          .select("id, event_id")
          .eq("owner_id", ownerId)
          .in("event_id", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) {
        const id = EventIdSchema.parse(row.event_id);
        out.set(id, [...(out.get(id) ?? []), row.id]);
      }
    }
    return out;
  }

  /** apply_series_edit takes the owner from the session (auth.uid()), never from an argument. */
  async applySeriesWrites(_ownerId: UserId, writes: readonly SeriesWrite[]) {
    const { error } = await this.db.rpc("apply_series_edit", {
      p_writes: writes.map(seriesWriteToJson),
    } as never);
    if (error)
      throw error.code === "P0002"
        ? new DomainError("not_found", "Event not found")
        : failure("apply_series_edit", error);
  }

  async originsOf(
    ownerId: UserId,
    eventIds: readonly string[],
  ): Promise<Map<EventId, EventOrigin>> {
    const origins = new Map<EventId, EventOrigin>();
    for (const chunk of chunks(eventIds)) {
      const rows = await readAll("imports read", (from, to) =>
        this.db
          .from("imports")
          .select("event_id, provider, calendar_name, calendar_source_id")
          .eq("owner_id", ownerId)
          .in("event_id", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) {
        if (row.event_id === null) continue;
        origins.set(row.event_id as EventId, {
          provider: ProviderSchema.parse(row.provider),
          calendarName: row.calendar_name,
          calendarSourceId:
            row.calendar_source_id === null
              ? null
              : CalendarSourceIdSchema.parse(row.calendar_source_id),
        });
      }
    }
    return origins;
  }
}
