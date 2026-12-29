import type { SupabaseClient } from "@supabase/supabase-js";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { LifeArea, LifeAreaTemplate } from "@/modules/life-areas/domain";
import { DomainError, type Instant, type LifeAreaId, type UserId } from "@/modules/shared/domain";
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

  async insert(
    ownerId: UserId,
    area: { name: string; color: string; kind: "custom"; weight: 5; sortOrder: number },
    now: Instant,
  ): Promise<LifeArea> {
    const { data, error } = await this.db
      .from("life_areas")
      .insert({
        owner_id: ownerId,
        name: area.name,
        kind: area.kind,
        color: area.color,
        weight: area.weight,
        sort_order: area.sortOrder,
        created_at: now,
        updated_at: now,
      })
      .select()
      .single();
    if (error) throw new DomainError("storage_failed", `Life area insert failed: ${error.code}`);
    return lifeAreaFromRow(data);
  }

  async update(
    ownerId: UserId,
    id: LifeAreaId,
    fields: { name?: string; color?: string; counts?: boolean },
  ) {
    const { error } = await this.db
      .from("life_areas")
      .update(fields)
      .eq("owner_id", ownerId)
      .eq("id", id);
    if (error) throw new DomainError("storage_failed", `Life area update failed: ${error.code}`);
  }

  async archive(ownerId: UserId, id: LifeAreaId, now: Instant) {
    const { error } = await this.db
      .from("life_areas")
      .update({ archived_at: now }) // updated_at is the trigger's
      .eq("owner_id", ownerId)
      .eq("id", id);
    if (error) throw new DomainError("storage_failed", `Life area archive failed: ${error.code}`);
  }
}
