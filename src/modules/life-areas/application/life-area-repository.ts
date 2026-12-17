import type {
  ChecklistItemId,
  Instant,
  LifeAreaId,
  PersonId,
  UserId,
} from "@/modules/shared/domain";
import type { ChecklistItem, LifeArea, LifeAreaTemplate, Person } from "../domain";

export interface LifeAreaRepository {
  list(ownerId: UserId): Promise<LifeArea[]>;
  /** Inserts templates in order (index = sort order); rows whose active name already exists are skipped. */
  insertMany(ownerId: UserId, areas: readonly LifeAreaTemplate[], now: Instant): Promise<void>;
  insert(
    ownerId: UserId,
    area: { name: string; color: string; kind: "custom"; weight: 5; sortOrder: number },
    now: Instant,
  ): Promise<LifeArea>;
  update(
    ownerId: UserId,
    id: LifeAreaId,
    fields: { name?: string; color?: string; counts?: boolean },
  ): Promise<void>;
  archive(ownerId: UserId, id: LifeAreaId, now: Instant): Promise<void>;
}

export interface PeopleRepository {
  list(userId: UserId): Promise<Person[]>;
  insert(userId: UserId, person: Omit<Person, "id" | "createdAt">, now: Instant): Promise<Person>;
  update(
    userId: UserId,
    id: PersonId,
    fields: Partial<Pick<Person, "name" | "everyDays" | "lastSeenOn">>,
  ): Promise<void>;
  remove(userId: UserId, id: PersonId): Promise<void>;
}

export interface ChecklistRepository {
  list(userId: UserId): Promise<ChecklistItem[]>;
  insert(userId: UserId, item: Omit<ChecklistItem, "id">, now: Instant): Promise<ChecklistItem>;
  update(
    userId: UserId,
    id: ChecklistItemId,
    fields: Partial<Pick<ChecklistItem, "text" | "done">>,
  ): Promise<void>;
  remove(userId: UserId, id: ChecklistItemId): Promise<void>;
  removeDone(userId: UserId, areaId: LifeAreaId): Promise<void>;
  /** Sets sortOrder to each id's index. */
  reorder(userId: UserId, areaId: LifeAreaId, ids: ChecklistItemId[]): Promise<void>;
}
