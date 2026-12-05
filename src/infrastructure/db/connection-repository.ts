import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConnectionRepository, SyncOutcome } from "@/modules/integrations/application/ports";
import type { Connection, Provider } from "@/modules/integrations/domain";
import {
  DomainError,
  type CalendarConnectionId,
  type Instant,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { connectionFromRow } from "./mappers";

export class SupabaseConnectionRepository implements ConnectionRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(ownerId: UserId): Promise<Connection[]> {
    const { data, error } = await this.db
      .from("connections")
      .select("*")
      .eq("owner_id", ownerId)
      .order("created_at");
    if (error) throw new DomainError("storage_failed", `connections read failed: ${error.code}`);
    return data.map(connectionFromRow);
  }

  async get(ownerId: UserId, provider: Provider): Promise<Connection | null> {
    const { data, error } = await this.db
      .from("connections")
      .select("*")
      .eq("owner_id", ownerId)
      .eq("provider", provider)
      .maybeSingle();
    if (error) throw new DomainError("storage_failed", `connections read failed: ${error.code}`);
    return data === null ? null : connectionFromRow(data);
  }

  // Only the payload's columns change on conflict, so sync history and the lease survive.
  async upsert(ownerId: UserId, provider: Provider, accountLabel: string | null, _now: Instant) {
    const { data, error } = await this.db
      .from("connections")
      .upsert(
        {
          owner_id: ownerId,
          provider,
          account_label: accountLabel,
          status: "active",
          last_error_code: null,
        },
        { onConflict: "owner_id,provider" },
      )
      .select()
      .single();
    if (error) throw new DomainError("storage_failed", `connections upsert failed: ${error.code}`);
    return connectionFromRow(data);
  }

  // One conditional update: Postgres re-checks the WHERE after a concurrent writer commits,
  // so of two simultaneous callers only one gets the row back.
  async tryStartSync(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    now: Instant,
    leaseSeconds: number,
  ): Promise<boolean> {
    const expired = new Date(Date.parse(now) - leaseSeconds * 1000).toISOString();
    const { data, error } = await this.db
      .from("connections")
      .update({ sync_started_at: now })
      .eq("id", connectionId)
      .eq("owner_id", ownerId)
      .or(`sync_started_at.is.null,sync_started_at.lt."${expired}"`)
      .select("id");
    if (error) throw new DomainError("storage_failed", `connections update failed: ${error.code}`);
    return data.length > 0;
  }

  async finishSync(ownerId: UserId, connectionId: CalendarConnectionId, outcome: SyncOutcome) {
    const { error } = await this.db
      .from("connections")
      .update(
        outcome.ok
          ? {
              status: "active",
              last_synced_at: outcome.at,
              last_error_code: null,
              sync_started_at: null,
            }
          : { status: outcome.status, last_error_code: outcome.code, sync_started_at: null },
      )
      .eq("id", connectionId)
      .eq("owner_id", ownerId);
    if (error) throw new DomainError("storage_failed", `connections update failed: ${error.code}`);
  }

  async delete(ownerId: UserId, connectionId: CalendarConnectionId) {
    const { error } = await this.db
      .from("connections")
      .delete()
      .eq("id", connectionId)
      .eq("owner_id", ownerId);
    if (error) throw new DomainError("storage_failed", `connections delete failed: ${error.code}`);
  }
}
