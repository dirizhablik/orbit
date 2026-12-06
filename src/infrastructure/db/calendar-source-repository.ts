import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CalendarSourceInput,
  CalendarSourcePatch,
  CalendarSourceRepository,
} from "@/modules/integrations/application/ports";
import type { CalendarSource } from "@/modules/integrations/domain";
import {
  DomainError,
  type CalendarConnectionId,
  type CalendarSourceId,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { calendarSourceFromRow } from "./mappers";

export class SupabaseCalendarSourceRepository implements CalendarSourceRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(ownerId: UserId, connectionId?: CalendarConnectionId): Promise<CalendarSource[]> {
    let query = this.db.from("calendar_sources").select("*").eq("owner_id", ownerId);
    if (connectionId) query = query.eq("connection_id", connectionId);
    const { data, error } = await query.order("name").order("id");
    if (error) {
      throw new DomainError("storage_failed", `calendar_sources read failed: ${error.code}`);
    }
    return data.map(calendarSourceFromRow);
  }

  async upsertMany(
    ownerId: UserId,
    connectionId: CalendarConnectionId,
    sources: CalendarSourceInput[],
  ) {
    if (sources.length === 0) return;
    const { error } = await this.db.from("calendar_sources").upsert(
      sources.map((s) => ({
        owner_id: ownerId,
        connection_id: connectionId,
        external_id: s.externalId,
        name: s.name,
        color: s.color,
        time_zone: s.timeZone,
        included: s.included,
        default_life_area_id: s.defaultLifeAreaId,
      })),
      { onConflict: "connection_id,external_id" },
    );
    if (error) {
      throw new DomainError("storage_failed", `calendar_sources upsert failed: ${error.code}`);
    }
  }

  async update(ownerId: UserId, sourceId: CalendarSourceId, patch: CalendarSourcePatch) {
    if (Object.values(patch).every((value) => value === undefined)) return;
    // Undefined fields drop out of the JSON body; explicit nulls are written.
    const { error } = await this.db
      .from("calendar_sources")
      .update({
        included: patch.included,
        default_life_area_id: patch.defaultLifeAreaId,
        sync_token: patch.syncToken,
        etag: patch.etag,
        last_synced_at: patch.lastSyncedAt,
        window_pulled_at: patch.windowPulledAt,
      })
      .eq("id", sourceId)
      .eq("owner_id", ownerId);
    if (error) {
      throw new DomainError("storage_failed", `calendar_sources update failed: ${error.code}`);
    }
  }
}
