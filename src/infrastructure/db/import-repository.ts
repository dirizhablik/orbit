import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ImportKey,
  ImportRecord,
  ImportRepository,
  ListedImport,
  ImportWrite,
} from "@/modules/integrations/application/ports";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import { ProviderSchema } from "@/modules/integrations/domain";
import {
  DomainError,
  EventIdSchema,
  InstantSchema,
  type CalendarSourceId,
  type EventId,
  type UserId,
} from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { instant, newEventToJson } from "./mappers";
import { chunks, readAll } from "./synced-item-repository";

type ImportRow = Database["public"]["Tables"]["imports"]["Row"];

const recordFromRow = (row: ImportRow): ImportRecord => ({
  provider: ProviderSchema.parse(row.provider),
  calendarExternalId: row.calendar_external_id,
  externalId: row.external_id,
  eventId: row.event_id === null ? null : EventIdSchema.parse(row.event_id),
  importedAt: InstantSchema.parse(instant(row.imported_at)),
  icalUid: row.ical_uid,
});

const importToJson = (write: ImportWrite) => ({
  provider: write.provider,
  calendar_external_id: write.calendarExternalId,
  calendar_source_id: write.calendarSourceId,
  calendar_name: write.calendarName,
  external_id: write.externalId,
  ical_uid: write.icalUid,
  event_id: write.eventId,
});

export class SupabaseImportRepository implements ImportRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async seen(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    externalIds: string[],
  ): Promise<Map<string, ImportRecord>> {
    const out = new Map<string, ImportRecord>();
    for (const chunk of chunks(externalIds)) {
      const rows = await readAll("imports read", (from, to) =>
        this.db
          .from("imports")
          .select("*")
          .eq("owner_id", ownerId)
          .eq("provider", calendar.provider)
          .eq("calendar_external_id", calendar.calendarExternalId)
          .in("external_id", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) out.set(row.external_id, recordFromRow(row));
    }
    return out;
  }

  async seenIcalUids(
    ownerId: UserId,
    icalUids: string[],
    exceptCalendarExternalId: string,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    for (const chunk of chunks(icalUids)) {
      const rows = await readAll("imports read", (from, to) =>
        this.db
          .from("imports")
          .select("ical_uid")
          .eq("owner_id", ownerId)
          .neq("calendar_external_id", exceptCalendarExternalId)
          .in("ical_uid", chunk)
          .order("id")
          .range(from, to),
      );
      for (const row of rows) if (row.ical_uid !== null) out.add(row.ical_uid);
    }
    return out;
  }

  async commit(
    ownerId: UserId,
    batch: { events: NewEvent[]; imports: ImportWrite[]; replace: EventId[] },
  ): Promise<number> {
    const { data, error } = await this.db.rpc("import_events", {
      p_owner: ownerId,
      p_events: batch.events.map(newEventToJson),
      p_imports: batch.imports.map(importToJson),
      p_replace: batch.replace,
    });
    if (error) throw new DomainError("storage_failed", `import_events failed: ${error.code}`);
    return data;
  }

  async listAll(ownerId: UserId): Promise<ListedImport[]> {
    const rows = await readAll("imports read", (from, to) =>
      this.db.from("imports").select("*").eq("owner_id", ownerId).order("id").range(from, to),
    );
    return rows.map((row) => ({ ...recordFromRow(row), calendarName: row.calendar_name }));
  }

  async relinkSource(
    ownerId: UserId,
    calendar: Pick<ImportKey, "provider" | "calendarExternalId">,
    calendarSourceId: CalendarSourceId,
  ): Promise<void> {
    const { error } = await this.db
      .from("imports")
      .update({ calendar_source_id: calendarSourceId })
      .eq("owner_id", ownerId)
      .eq("provider", calendar.provider)
      .eq("calendar_external_id", calendar.calendarExternalId)
      .is("calendar_source_id", null);
    if (error) throw new DomainError("storage_failed", `imports relink failed: ${error.code}`);
  }
}
