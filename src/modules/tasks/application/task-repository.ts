import type { TaskId, UserId } from "@/modules/shared/domain";
import type { Task, TaskStatus } from "@/modules/tasks/domain";

/**
 * Persistence port for tasks. Every method is scoped by `ownerId` so that a
 * caller cannot express an unscoped query; the Supabase adapter additionally
 * relies on row-level security as a second, independent control.
 */
export interface TaskRepository {
  findById(ownerId: UserId, id: TaskId): Promise<Task | null>;
  list(ownerId: UserId, filter?: { statuses?: readonly TaskStatus[] }): Promise<Task[]>;
  save(task: Task): Promise<void>;
  delete(ownerId: UserId, id: TaskId): Promise<boolean>;
}
