import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRepository } from "@/modules/integrations/application/ports";
import type { EventOrigin, StoredEvent } from "@/modules/events/domain/stored-event";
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
import { eventFromRow, instant } from "./mappers";
import { chunks, readAll } from "./synced-item-repository";

const DAY_MS = 86_400_000;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

type EventRow = Database["public"]["Tables"]["events"]["Row"];

export class SupabaseEventRepository implements EventRepository {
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
          .select("*")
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
          .select("*")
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
      [...plain, ...seriesRows].map((row) => row.id),
      ownerId,
    );
    const withOrigin = (row: EventRow) => ({
      ...eventFromRow(row),
      origin: origins.get(row.id) ?? null,
    });
    return {
      events: plain.map(withOrigin),
      series: seriesRows.map(withOrigin),
      exceptionKeys,
    };
  }

  async listAll(ownerId: UserId): Promise<StoredEvent[]> {
    const rows = await readAll("events read", (from, to) =>
      this.db.from("events").select("*").eq("owner_id", ownerId).order("id").range(from, to),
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

  /** Auto-assignment: `area_set_by_user` stays false. One update per area, not per event. */
  async setAreas(ownerId: UserId, updates: { id: EventId; lifeAreaId: LifeAreaId | null }[]) {
    const byArea = new Map<LifeAreaId | null, EventId[]>();
    for (const { id, lifeAreaId } of updates) {
      byArea.set(lifeAreaId, [...(byArea.get(lifeAreaId) ?? []), id]);
    }
    for (const [lifeAreaId, ids] of byArea) {
      for (const chunk of chunks(ids)) {
        const { error } = await this.db
          .from("events")
          .update({ life_area_id: lifeAreaId })
          .eq("owner_id", ownerId)
          .eq("area_set_by_user", false)
          .in("id", chunk);
        if (error) throw new DomainError("storage_failed", `events update failed: ${error.code}`);
      }
    }
  }

  private async originsOf(eventIds: string[], ownerId: UserId): Promise<Map<string, EventOrigin>> {
    const origins = new Map<string, EventOrigin>();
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
        origins.set(row.event_id, {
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
