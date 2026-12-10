import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import type { Instant, TaskId, UserId } from "@/modules/shared/domain";
import type { RestorableTask, Task, TaskFields, TaskStatus } from "@/modules/tasks/domain";

export type TaskChanges = Partial<TaskFields & { status: TaskStatus; completedAt: Instant | null }>;

/**
 * Persistence port for tasks. Every method is scoped by `ownerId` so that a caller cannot express
 * an unscoped query; the Supabase adapter also relies on row-level security. A write that matches
 * no row throws DomainError("not_found").
 */
export interface TaskRepository {
  newId(): TaskId;
  get(ownerId: UserId, id: TaskId): Promise<Task | null>;
  /** Every task that is not done or cancelled, Canvas ones included, with its block. */
  listOpen(ownerId: UserId): Promise<Task[]>;
  /** Done tasks completed at or after `since`. */
  listCompletedSince(ownerId: UserId, since: Instant): Promise<Task[]>;
  insert(ownerId: UserId, task: RestorableTask & { source: "orbit" }): Promise<void>;
  update(ownerId: UserId, id: TaskId, fields: TaskChanges): Promise<void>;
  remove(ownerId: UserId, id: TaskId): Promise<void>;
}

export interface TaskDeps {
  tasks: TaskRepository;
  areas: LifeAreaRepository;
  profiles: ProfileRepository;
}
