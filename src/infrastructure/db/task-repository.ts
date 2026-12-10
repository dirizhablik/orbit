import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DomainError,
  TaskIdSchema,
  type Instant,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import type { TaskChanges, TaskRepository } from "@/modules/tasks/application/task-repository";
import type { RestorableTask, Task, TaskDeadline } from "@/modules/tasks/domain";
import type { Database } from "./database.types";
import { taskFromRow } from "./mappers";
import { TASK_SELECT, readAll } from "./synced-item-repository";

type TaskUpdate = Database["public"]["Tables"]["tasks"]["Update"];

/** Error text carries the operation and Postgres code only, never row content. */
const failure = (what: string, error: { code: string }) =>
  error.code === "23505"
    ? new DomainError("conflict", `${what} failed: ${error.code}`)
    : new DomainError("storage_failed", `${what} failed: ${error.code}`);

const dueColumns = (due: TaskDeadline | null) => ({
  due_at: due?.kind === "instant" ? due.at : null,
  due_date: due?.kind === "date" ? due.date : null,
  due_time_zone: due?.kind === "date" ? due.timeZone : null,
});

/** Only the columns a user may update (the grant), so `updated_at` stays the trigger's. */
function changesToRow(c: TaskChanges): TaskUpdate {
  return {
    ...(c.title !== undefined && { title: c.title }),
    ...(c.lifeAreaId !== undefined && { life_area_id: c.lifeAreaId }),
    ...(c.estimateMinutes !== undefined && { estimate_minutes: c.estimateMinutes }),
    ...(c.due !== undefined && dueColumns(c.due)),
    ...(c.status !== undefined && { status: c.status }),
    ...(c.completedAt !== undefined && { completed_at: c.completedAt }),
  };
}

export class SupabaseTaskRepository implements TaskRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  newId(): TaskId {
    return TaskIdSchema.parse(crypto.randomUUID());
  }

  async get(ownerId: UserId, id: TaskId): Promise<Task | null> {
    const { data, error } = await this.db
      .from("tasks")
      .select(TASK_SELECT)
      .eq("owner_id", ownerId)
      .eq("id", id)
      .maybeSingle();
    if (error) throw failure("tasks read", error);
    return data && taskFromRow(data);
  }

  async listOpen(ownerId: UserId): Promise<Task[]> {
    const rows = await readAll("tasks read", (from, to) =>
      this.db
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_id", ownerId)
        .not("status", "in", "(done,cancelled)")
        .order("id")
        .range(from, to),
    );
    return rows.map(taskFromRow);
  }

  async listCompletedSince(ownerId: UserId, since: Instant): Promise<Task[]> {
    const rows = await readAll("tasks read", (from, to) =>
      this.db
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_id", ownerId)
        .eq("status", "done")
        .gte("completed_at", since)
        .order("id")
        .range(from, to),
    );
    return rows.map(taskFromRow);
  }

  async insert(ownerId: UserId, task: RestorableTask & { source: "orbit" }): Promise<void> {
    const { error } = await this.db.from("tasks").insert({
      id: task.id,
      owner_id: ownerId,
      source: "orbit",
      title: task.title,
      life_area_id: task.lifeAreaId,
      estimate_minutes: task.estimateMinutes,
      ...dueColumns(task.due),
      status: task.status,
      completed_at: task.completedAt,
      created_at: task.createdAt,
    });
    if (error) throw failure("tasks insert", error);
  }

  async update(ownerId: UserId, id: TaskId, fields: TaskChanges): Promise<void> {
    const row = changesToRow(fields);
    if (Object.keys(row).length === 0) {
      if ((await this.get(ownerId, id)) === null)
        throw new DomainError("not_found", "Task not found");
      return;
    }
    const { data, error } = await this.db
      .from("tasks")
      .update(row)
      .eq("owner_id", ownerId)
      .eq("id", id)
      .select("id");
    if (error) throw failure("tasks update", error);
    if (data.length === 0) throw new DomainError("not_found", "Task not found");
  }

  async remove(ownerId: UserId, id: TaskId): Promise<void> {
    const { data, error } = await this.db
      .from("tasks")
      .delete()
      .eq("owner_id", ownerId)
      .eq("id", id)
      .select("id");
    if (error) throw failure("tasks delete", error);
    if (data.length === 0) throw new DomainError("not_found", "Task not found");
  }
}
