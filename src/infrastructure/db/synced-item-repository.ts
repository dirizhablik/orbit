import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncedItemRepository } from "@/modules/integrations/application/ports";
import {
  ProviderSchema,
  type CalendarSource,
  type StoredEvent,
  type StoredTask,
  type SyncedEventDraft,
  type SyncedTaskDraft,
} from "@/modules/integrations/domain";
import {
  DomainError,
  type CalendarSourceId,
  type Instant,
  type InstantRange,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { eventToRow, storedEventFromRow, storedTaskFromRow, taskToRow } from "./mappers";

/** Rows asked for per page; a server max_rows below this only means more pages. */
const PAGE = 1000;
/** Ids per `in.(…)` filter, keeping the request URL well under proxy limits. */
const CHUNK = 100;
const DAY_MS = 86_400_000;
const ON_CONFLICT = "owner_id,calendar_source_id,external_id";

type Result<T> = { data: T[] | null; error: { code: string } | null };

const utcDate = (instant: Instant) => instant.slice(0, 10);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

/** One row per external id (last wins): Postgres rejects an upsert that hits a row twice. */
function lastPerExternalId<T extends { externalId: string }>(drafts: readonly T[]): T[] {
  return [...new Map(drafts.map((draft) => [draft.externalId, draft])).values()];
}

/** Reads until an empty page, so a large calendar is never cut at max_rows, whatever it is. */
export async function readAll<T>(
  what: string,
  page: (from: number, to: number) => PromiseLike<Result<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  // Offsets advance by rows received, so a page capped below PAGE still skips nothing.
  for (let from = 0; ; from = rows.length) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new DomainError("storage_failed", `${what} failed: ${error.code}`);
    if (!data?.length) return rows;
    rows.push(...data);
  }
}

export class SupabaseSyncedItemRepository implements SyncedItemRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async upsertEvents(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedEventDraft[],
    _now: Instant,
  ): Promise<number> {
    const unique = lastPerExternalId(drafts);
    if (unique.length === 0) return 0;
    const provider = await this.providerOf(ownerId, source);
    const { count, error } = await this.db.from("events").upsert(
      unique.map((draft) => eventToRow(ownerId, source, provider, draft)),
      { onConflict: ON_CONFLICT, count: "exact" },
    );
    if (error) throw new DomainError("storage_failed", `events upsert failed: ${error.code}`);
    return count ?? unique.length;
  }

  async cancelEvents(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    externalIds: string[],
    _now: Instant,
  ): Promise<number> {
    let changed = 0;
    for (const chunk of chunks(externalIds)) {
      const { count, error } = await this.db
        .from("events")
        .update({ cancelled: true }, { count: "exact" })
        .eq("owner_id", ownerId)
        .eq("calendar_source_id", sourceId)
        .in("external_id", chunk);
      if (error) throw new DomainError("storage_failed", `events update failed: ${error.code}`);
      changed += count ?? 0;
    }
    return changed;
  }

  async upsertTasks(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedTaskDraft[],
    _now: Instant,
  ): Promise<number> {
    const unique = lastPerExternalId(drafts);
    if (unique.length === 0) return 0;
    const { count, error } = await this.db.from("tasks").upsert(
      unique.map((draft) => taskToRow(ownerId, source, draft)),
      { onConflict: ON_CONFLICT, count: "exact" },
    );
    if (error) throw new DomainError("storage_failed", `tasks upsert failed: ${error.code}`);
    return count ?? unique.length;
  }

  /** "Upcoming" matches the fake: starts or is due at/after `now`, or on/after its UTC date. */
  async deleteUpcomingMissing(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    now: Instant,
  ): Promise<number> {
    const today = utcDate(now);
    const [events, tasks] = await Promise.all([
      this.unkept(
        "events",
        ownerId,
        sourceId,
        keepExternalIds,
        `start_at.gte."${now}",start_date.gte.${today}`,
      ),
      this.unkept(
        "tasks",
        ownerId,
        sourceId,
        keepExternalIds,
        `due_at.gte."${now}",due_date.gte.${today}`,
      ),
    ]);
    return (
      (await this.deleteIds("events", ownerId, events)) +
      (await this.deleteIds("tasks", ownerId, tasks))
    );
  }

  /**
   * Timed events by instant overlap. All-day events only when their whole UTC-midnight span lies
   * inside the range: such a day overlaps the range in every zone, so the provider must have
   * listed it, and an edge day that a provider in another zone may have left out is kept.
   */
  async deleteEventsMissingInRange(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    range: InstantRange,
  ): Promise<number> {
    const firstDay =
      Date.parse(range.start) % DAY_MS === 0 ? utcDate(range.start) : addDays(range.start, 1);
    const ids = await this.unkept(
      "events",
      ownerId,
      sourceId,
      keepExternalIds,
      `and(start_at.lt."${range.end}",end_at.gt."${range.start}"),` +
        `and(start_date.gte.${firstDay},end_date.lte.${utcDate(range.end)})`,
    );
    return this.deleteIds("events", ownerId, ids);
  }

  async deleteBySource(ownerId: UserId, sourceId: CalendarSourceId): Promise<void> {
    for (const table of ["events", "tasks"] as const) {
      const { error } = await this.db
        .from(table)
        .delete()
        .eq("owner_id", ownerId)
        .eq("calendar_source_id", sourceId);
      if (error) throw new DomainError("storage_failed", `${table} delete failed: ${error.code}`);
    }
  }

  /** Date-only rows use the range's UTC dates widened a day each side; buildCalendar trims. */
  async listRange(
    ownerId: UserId,
    range: InstantRange,
  ): Promise<{ events: StoredEvent[]; tasks: StoredTask[] }> {
    const [lo, hi] = [addDays(range.start, -1), addDays(range.end, 1)];
    const [events, tasks] = await Promise.all([
      readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select("*")
          .eq("owner_id", ownerId)
          .neq("source", "orbit")
          .or(
            `and(start_at.lt."${range.end}",end_at.gt."${range.start}"),` +
              `and(start_date.lte.${hi},end_date.gt.${lo})`,
          )
          .order("id")
          .range(from, to),
      ),
      readAll("tasks read", (from, to) =>
        this.db
          .from("tasks")
          .select("*")
          .eq("owner_id", ownerId)
          .neq("source", "orbit")
          .or(
            `and(due_at.gte."${range.start}",due_at.lt."${range.end}"),` +
              `and(due_date.gte.${lo},due_date.lte.${hi})`,
          )
          .order("id")
          .range(from, to),
      ),
    ]);
    return { events: events.map(storedEventFromRow), tasks: tasks.map(storedTaskFromRow) };
  }

  async listAll(ownerId: UserId): Promise<{ events: StoredEvent[]; tasks: StoredTask[] }> {
    const [events, tasks] = await Promise.all([
      readAll("events read", (from, to) =>
        this.db
          .from("events")
          .select("*")
          .eq("owner_id", ownerId)
          .neq("source", "orbit")
          .order("id")
          .range(from, to),
      ),
      readAll("tasks read", (from, to) =>
        this.db
          .from("tasks")
          .select("*")
          .eq("owner_id", ownerId)
          .neq("source", "orbit")
          .order("id")
          .range(from, to),
      ),
    ]);
    return { events: events.map(storedEventFromRow), tasks: tasks.map(storedTaskFromRow) };
  }

  private async providerOf(ownerId: UserId, source: CalendarSource) {
    const { data, error } = await this.db
      .from("connections")
      .select("provider")
      .eq("id", source.connectionId)
      .eq("owner_id", ownerId)
      .single();
    if (error) throw new DomainError("storage_failed", `connections read failed: ${error.code}`);
    return ProviderSchema.parse(data.provider);
  }

  /**
   * Ids of the source's rows matching `filter` whose external id isn't kept. The keep list is
   * matched here, not sent as `not.in.(…)`: a feed can list thousands of ids, too many for a URL.
   */
  private async unkept(
    table: "events" | "tasks",
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    filter: string,
  ): Promise<string[]> {
    const keep = new Set(keepExternalIds);
    const rows = await readAll(`${table} read`, (from, to) =>
      this.db
        .from(table)
        .select("id, external_id")
        .eq("owner_id", ownerId)
        .eq("calendar_source_id", sourceId)
        .or(filter)
        .order("id")
        .range(from, to),
    );
    return rows.flatMap((row) => (keep.has(row.external_id ?? "") ? [] : [row.id]));
  }

  private async deleteIds(table: "events" | "tasks", ownerId: UserId, ids: string[]) {
    let deleted = 0;
    for (const chunk of chunks(ids)) {
      const { count, error } = await this.db
        .from(table)
        .delete({ count: "exact" })
        .eq("owner_id", ownerId)
        .in("id", chunk);
      if (error) throw new DomainError("storage_failed", `${table} delete failed: ${error.code}`);
      deleted += count ?? 0;
    }
    return deleted;
  }
}
