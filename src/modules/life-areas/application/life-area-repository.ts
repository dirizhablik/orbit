import type { Instant, UserId } from "@/modules/shared/domain";
import type { LifeArea, LifeAreaTemplate } from "../domain";

export interface LifeAreaRepository {
  list(ownerId: UserId): Promise<LifeArea[]>;
  /** Inserts templates in order (index = sort order); rows whose active name already exists are skipped. */
  insertMany(ownerId: UserId, areas: readonly LifeAreaTemplate[], now: Instant): Promise<void>;
}
