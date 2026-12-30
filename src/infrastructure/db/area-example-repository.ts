import type { SupabaseClient } from "@supabase/supabase-js";
import type { AreaExampleRepository } from "@/modules/area-guess/application/ports";
import type { AreaExample } from "@/modules/area-guess/domain";
import { DomainError, type LifeAreaId, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { readAll } from "./synced-item-repository";

/** Error text carries the operation and Postgres code only, never a title. */
function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `area_examples ${what} failed: ${error.code}`);
}

const extrasOf = (row: { area_example_extras: { life_area_id: string }[] }) =>
  row.area_example_extras.map((x) => x.life_area_id as LifeAreaId);

/** Every query filters by owner: the daily job runs it on the admin client, without RLS. */
export class SupabaseAreaExampleRepository implements AreaExampleRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(userId: UserId): Promise<AreaExample[]> {
    const rows = await readAll("area_examples read", (from, to) =>
      this.db
        .from("area_examples")
        .select("title, life_area_id, vector, area_example_extras(life_area_id)")
        .eq("owner_id", userId)
        .order("updated_at", { ascending: false })
        .order("title")
        .range(from, to),
    );
    return rows.map((row) => ({
      title: row.title,
      lifeAreaId: row.life_area_id as LifeAreaId | null,
      alsoLifeAreaIds: extrasOf(row),
      vector: row.vector,
    }));
  }

  /**
   * The example, then its extras through set_example_extras, which skips a new main area. That RPC
   * needs a session: only a user's answer teaches, never the daily job.
   */
  async upsert(userId: UserId, example: AreaExample): Promise<void> {
    const { error } = await this.db.from("area_examples").upsert(
      {
        owner_id: userId,
        title: example.title,
        life_area_id: example.lifeAreaId,
        vector: [...example.vector],
      },
      { onConflict: "owner_id,title" },
    );
    if (error) fail("upsert", error);
    const extras = await this.db.rpc("set_example_extras", {
      p_title: example.title,
      p_area_ids: [...example.alsoLifeAreaIds],
    });
    if (extras.error) fail("extras write", extras.error);
  }

  async listAll(userId: UserId): Promise<Omit<AreaExample, "vector">[]> {
    const rows = await readAll("area_examples read", (from, to) =>
      this.db
        .from("area_examples")
        .select("title, life_area_id, area_example_extras(life_area_id)")
        .eq("owner_id", userId)
        .order("title")
        .range(from, to),
    );
    return rows.map((row) => ({
      title: row.title,
      lifeAreaId: row.life_area_id as LifeAreaId | null,
      alsoLifeAreaIds: extrasOf(row),
    }));
  }
}
