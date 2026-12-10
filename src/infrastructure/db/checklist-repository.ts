import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChecklistRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ChecklistItem } from "@/modules/life-areas/domain";
import {
  DomainError,
  type ChecklistItemId,
  type Instant,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { checklistItemFromRow } from "./mappers";

function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `Checklist ${what} failed: ${error.code}`);
}

export class SupabaseChecklistRepository implements ChecklistRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(userId: UserId): Promise<ChecklistItem[]> {
    const { data, error } = await this.db
      .from("checklist_items")
      .select("*")
      .eq("owner_id", userId)
      .order("sort_order");
    if (error) fail("read", error);
    return data.map(checklistItemFromRow);
  }

  async insert(
    userId: UserId,
    item: Omit<ChecklistItem, "id">,
    now: Instant,
  ): Promise<ChecklistItem> {
    const { data, error } = await this.db
      .from("checklist_items")
      .insert({
        owner_id: userId,
        life_area_id: item.lifeAreaId,
        text: item.text,
        done: item.done,
        sort_order: item.sortOrder,
        created_at: now,
      })
      .select()
      .single();
    if (error) fail("insert", error);
    return checklistItemFromRow(data);
  }

  async update(
    userId: UserId,
    id: ChecklistItemId,
    fields: Partial<Pick<ChecklistItem, "text" | "done">>,
  ) {
    const { error } = await this.db
      .from("checklist_items")
      .update(fields)
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) fail("update", error);
  }

  async remove(userId: UserId, id: ChecklistItemId) {
    const { error } = await this.db
      .from("checklist_items")
      .delete()
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) fail("delete", error);
  }

  async removeDone(userId: UserId, areaId: LifeAreaId) {
    const { error } = await this.db
      .from("checklist_items")
      .delete()
      .eq("owner_id", userId)
      .eq("life_area_id", areaId)
      .eq("done", true);
    if (error) fail("clear", error);
  }

  async reorder(userId: UserId, areaId: LifeAreaId, ids: ChecklistItemId[]) {
    // No unique constraint on sort_order, so per-row updates cannot collide.
    const results = await Promise.all(
      ids.map((id, index) =>
        this.db
          .from("checklist_items")
          .update({ sort_order: index })
          .eq("owner_id", userId)
          .eq("life_area_id", areaId)
          .eq("id", id),
      ),
    );
    for (const { error } of results) if (error) fail("reorder", error);
  }
}
