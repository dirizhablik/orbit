import type { SupabaseClient } from "@supabase/supabase-js";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { LifeArea, LifeAreaTemplate } from "@/modules/life-areas/domain";
import { DomainError, type Instant, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { lifeAreaFromRow } from "./mappers";

const UNIQUE_VIOLATION = "23505";

export class SupabaseLifeAreaRepository implements LifeAreaRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(ownerId: UserId): Promise<LifeArea[]> {
    const { data, error } = await this.db
      .from("life_areas")
      .select("*")
      .eq("owner_id", ownerId)
      .is("archived_at", null)
      .order("sort_order");
    if (error) throw new DomainError("storage_failed", `Life area read failed: ${error.code}`);
    return data.map(lifeAreaFromRow);
  }

  // One insert per row: the active-name unique index is an expression index, which PostgREST
  // upsert cannot target, so a duplicate surfaces as 23505 and is skipped per row.
  async insertMany(ownerId: UserId, areas: readonly LifeAreaTemplate[], now: Instant) {
    const results = await Promise.all(
      areas.map((area, index) =>
        this.db.from("life_areas").insert({
          owner_id: ownerId,
          name: area.name,
          kind: area.kind,
          color: area.color,
          weight: area.weight,
          sort_order: index,
          created_at: now,
          updated_at: now,
        }),
      ),
    );
    for (const { error } of results) {
      if (error && error.code !== UNIQUE_VIOLATION) {
        throw new DomainError("storage_failed", `Life area insert failed: ${error.code}`);
      }
    }
  }
}
