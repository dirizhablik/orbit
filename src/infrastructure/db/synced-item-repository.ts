import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncedItemRepository } from "@/modules/integrations/application/ports";
import type { Task } from "@/modules/tasks/domain";
import { type CalendarSource, type SyncedTaskDraft } from "@/modules/integrations/domain";
import {
  DomainError,
  type CalendarSourceId,
  type Instant,
  type InstantRange,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { taskFromRow, taskToRow } from "./mappers";

/** Rows asked for per page; a server max_rows below this only means more pages. */
const PAGE = 1000;
/** Ids per `in.(…)` filter, keeping the request URL well under proxy limits. */
const CHUNK = 100;
const DAY_MS = 86_400_000;
/** A task with the event that holds its time (at most one, by the unique index on events.task_id). */
export const TASK_SELECT = "*, events!events_owner_id_task_id_fkey(id, start_at, end_at)";

type Result<T> = { data: T[] | null; error: { code: string } | null };

const utcDate = (instant: Instant) => instant.slice(0, 10);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

export function chunks<T>(items: readonly T[]): T[][] {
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

  async upsertTasks(
    ownerId: UserId,
    source: CalendarSource,
    drafts: SyncedTaskDraft[],
    _now: Instant,
  ): Promise<number> {
    const unique = lastPerExternalId(drafts);
    if (unique.length === 0) return 0;
    const { data, error } = await this.db.rpc("upsert_synced_tasks", {
      p_rows: unique.map((draft) => taskToRow(ownerId, source, draft)),
    });
    if (error) throw new DomainError("storage_failed", `tasks upsert failed: ${error.code}`);
    return data ?? unique.length;
  }

  /** "Upcoming" matches the fake: due at/after `now`, or on/after its UTC date. */
  async deleteUpcomingMissing(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    now: Instant,
  ): Promise<number> {
    const tasks = await this.unkept(
      ownerId,
      sourceId,
      keepExternalIds,
      `due_at.gte."${now}",due_date.gte.${utcDate(now)}`,
    );
    return this.deleteIds(ownerId, tasks);
  }

  async deleteBySource(ownerId: UserId, sourceId: CalendarSourceId): Promise<void> {
    const { error } = await this.db
      .from("tasks")
      .delete()
      .eq("owner_id", ownerId)
      .eq("calendar_source_id", sourceId);
    if (error) throw new DomainError("storage_failed", `tasks delete failed: ${error.code}`);
  }

  /** Date-only rows use the range's UTC dates widened a day each side; buildCalendar trims. */
  async listRange(ownerId: UserId, range: InstantRange): Promise<{ tasks: Task[] }> {
    const [lo, hi] = [addDays(range.start, -1), addDays(range.end, 1)];
    const tasks = await readAll("tasks read", (from, to) =>
      this.db
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_id", ownerId)
        .neq("source", "orbit")
        .or(
          `and(due_at.gte."${range.start}",due_at.lt."${range.end}"),` +
            `and(due_date.gte.${lo},due_date.lte.${hi})`,
        )
        .order("id")
        .range(from, to),
    );
    return { tasks: tasks.map(taskFromRow) };
  }

  async listByIds(ownerId: UserId, ids: readonly TaskId[]): Promise<Task[]> {
    const found: Task[] = [];
    for (const chunk of chunks(ids)) {
      const rows = await readAll("tasks read", (from, to) =>
        this.db
          .from("tasks")
          .select(TASK_SELECT)
          .eq("owner_id", ownerId)
          .in("id", chunk)
          .order("id")
          .range(from, to),
      );
      found.push(...rows.map(taskFromRow));
    }
    return found;
  }

  async listAll(ownerId: UserId): Promise<{ tasks: Task[] }> {
    const tasks = await readAll("tasks read", (from, to) =>
      this.db
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_id", ownerId)
        .neq("source", "orbit")
        .order("id")
        .range(from, to),
    );
    return { tasks: tasks.map(taskFromRow) };
  }

  /**
   * Ids of the source's rows matching `filter` whose external id isn't kept. The keep list is
   * matched here, not sent as `not.in.(…)`: a feed can list thousands of ids, too many for a URL.
   */
  private async unkept(
    ownerId: UserId,
    sourceId: CalendarSourceId,
    keepExternalIds: string[],
    filter: string,
  ): Promise<string[]> {
    const keep = new Set(keepExternalIds);
    const rows = await readAll("tasks read", (from, to) =>
      this.db
        .from("tasks")
        .select("id, external_id")
        .eq("owner_id", ownerId)
        .eq("calendar_source_id", sourceId)
        .or(filter)
        .order("id")
        .range(from, to),
    );
    return rows.flatMap((row) => (keep.has(row.external_id ?? "") ? [] : [row.id]));
  }

  private async deleteIds(ownerId: UserId, ids: string[]) {
    let deleted = 0;
    for (const chunk of chunks(ids)) {
      const { count, error } = await this.db
        .from("tasks")
        .delete({ count: "exact" })
        .eq("owner_id", ownerId)
        .in("id", chunk);
      if (error) throw new DomainError("storage_failed", `tasks delete failed: ${error.code}`);
      deleted += count ?? 0;
    }
    return deleted;
  }
}
