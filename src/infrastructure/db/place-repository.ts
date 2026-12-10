import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlaceRepository } from "@/modules/basics/application/ports";
import { placeKey, type Place, type PlaceWalk } from "@/modules/basics/domain";
import { DomainError, PlaceIdSchema, type PlaceId, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";

type Row = Database["public"]["Tables"]["places"]["Row"];

function toPlace(row: Row): Place {
  return {
    id: PlaceIdSchema.parse(row.id),
    name: row.name,
    key: row.key,
    isHome: row.is_home,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    geocoded: row.geocoded_at !== null,
    source: row.source === "you" ? "you" : "seen",
  };
}

export class SupabasePlaceRepository implements PlaceRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  private fail(what: string, error: { code: string }): never {
    throw new DomainError("storage_failed", `Place ${what} failed: ${error.code}`);
  }

  async list(userId: UserId): Promise<Place[]> {
    const { data, error } = await this.db
      .from("places")
      .select("*")
      .eq("owner_id", userId)
      .order("created_at")
      .order("key");
    if (error) this.fail("read", error);
    return data.map(toPlace);
  }

  async upsertSeen(userId: UserId, rows: { key: string; name: string }[]): Promise<void> {
    const { error } = await this.db.from("places").upsert(
      rows.map((r) => ({ owner_id: userId, key: r.key, name: r.name, source: "seen" })),
      { onConflict: "owner_id,key", ignoreDuplicates: true },
    );
    if (error) this.fail("save", error);
  }

  async rename(userId: UserId, id: PlaceId, name: string): Promise<void> {
    const { error } = await this.db
      .from("places")
      // A new name may be a new place on the map: look it up again.
      .update({ name, source: "you", lat: null, lng: null, geocoded_at: null })
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) this.fail("rename", error);
  }

  async setHome(userId: UserId, input: { name: string; address: string | null }): Promise<void> {
    const key = placeKey(input.name) ?? "home";
    const all = await this.list(userId);
    const oldHome = all.find((p) => p.isHome);
    const target = all.find((p) => p.key === key) ?? oldHome;
    if (oldHome && target?.id !== oldHome.id) {
      const { error } = await this.db
        .from("places")
        .update({ is_home: false })
        .eq("owner_id", userId)
        .eq("id", oldHome.id);
      if (error) this.fail("save", error);
    }
    const fields = { name: input.name, key, address: input.address, is_home: true, source: "you" };
    // A moved address makes the stored coordinates wrong.
    const moved =
      target && target.address !== input.address ? { lat: null, lng: null, geocoded_at: null } : {};
    const { error } = target
      ? await this.db
          .from("places")
          .update({ ...fields, ...moved })
          .eq("owner_id", userId)
          .eq("id", target.id)
      : await this.db.from("places").insert({ ...fields, owner_id: userId });
    if (error) this.fail("save", error);
  }

  async walks(userId: UserId): Promise<PlaceWalk[]> {
    const { data, error } = await this.db.from("place_walks").select("*").eq("owner_id", userId);
    if (error) this.fail("walk read", error);
    return data.map((r) => ({
      a: PlaceIdSchema.parse(r.place_a),
      b: PlaceIdSchema.parse(r.place_b),
      minutes: r.minutes,
      source: r.source === "you" ? "you" : "maps",
    }));
  }

  async setWalk(
    userId: UserId,
    a: PlaceId,
    b: PlaceId,
    minutes: number,
    source: PlaceWalk["source"],
  ): Promise<void> {
    const [place_a, place_b] = a < b ? [a, b] : [b, a];
    const row = { owner_id: userId, place_a, place_b, minutes, source };
    const table = this.db.from("place_walks");
    // A map service never replaces the student's own number: add the row if missing, then
    // refresh it only while it is still a map row.
    const { error } =
      source === "you"
        ? await table.upsert(row, { onConflict: "owner_id,place_a,place_b" })
        : await table.upsert(row, {
            onConflict: "owner_id,place_a,place_b",
            ignoreDuplicates: true,
          });
    if (!error && source === "maps") {
      const { error: e2 } = await this.db
        .from("place_walks")
        .update({ minutes })
        .eq("owner_id", userId)
        .eq("place_a", place_a)
        .eq("place_b", place_b)
        .eq("source", "maps");
      if (e2) this.fail("walk save", e2);
    }
    if (error) this.fail("walk save", error);
  }

  async setCoordinates(userId: UserId, id: PlaceId, lat: number, lng: number): Promise<void> {
    const { error } = await this.db
      .from("places")
      .update({ lat, lng, geocoded_at: new Date().toISOString() })
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) this.fail("save", error);
  }

  async markGeocoded(userId: UserId, id: PlaceId): Promise<void> {
    const { error } = await this.db
      .from("places")
      .update({ geocoded_at: new Date().toISOString() })
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) this.fail("save", error);
  }
}
