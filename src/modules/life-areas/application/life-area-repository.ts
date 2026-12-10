import type { Instant, LifeAreaId, UserId } from "@/modules/shared/domain";
import type { LifeArea, LifeAreaTemplate } from "../domain";

export interface LifeAreaRepository {
  list(ownerId: UserId): Promise<LifeArea[]>;
  /** Inserts templates in order (index = sort order); rows whose active name already exists are skipped. */
  insertMany(ownerId: UserId, areas: readonly LifeAreaTemplate[], now: Instant): Promise<void>;
  insert(
    ownerId: UserId,
    area: { name: string; color: string; kind: "custom"; weight: 5; sortOrder: number },
    now: Instant,
  ): Promise<LifeArea>;
  update(ownerId: UserId, id: LifeAreaId, fields: { name?: string; color?: string }): Promise<void>;
  archive(ownerId: UserId, id: LifeAreaId, now: Instant): Promise<void>;
}
