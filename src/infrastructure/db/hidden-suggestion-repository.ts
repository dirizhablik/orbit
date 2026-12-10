import type { SupabaseClient } from "@supabase/supabase-js";
import type { HiddenSuggestionRepository } from "@/modules/insights/application/ports";
import { DomainError, canonicalInstant, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";

function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `Hidden suggestion ${what} failed: ${error.code}`);
}

export class SupabaseHiddenSuggestionRepository implements HiddenSuggestionRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(userId: UserId): Promise<string[]> {
    const { data, error } = await this.db
      .from("hidden_suggestions")
      .select("key")
      .eq("owner_id", userId);
    if (error) fail("read", error);
    return data.map((r) => r.key);
  }

  async add(userId: UserId, key: string): Promise<void> {
    const { error } = await this.db
      .from("hidden_suggestions")
      .upsert({ owner_id: userId, key }, { onConflict: "owner_id,key", ignoreDuplicates: true });
    if (error) fail("save", error);
  }

  async listAll(userId: UserId) {
    const { data, error } = await this.db
      .from("hidden_suggestions")
      .select("key, created_at")
      .eq("owner_id", userId)
      .order("created_at")
      .order("key");
    if (error) fail("read", error);
    return data.map((r) => ({ key: r.key, createdAt: canonicalInstant(r.created_at) }));
  }
}
