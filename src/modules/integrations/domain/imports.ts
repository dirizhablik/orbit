import type { EventId, Instant } from "@/modules/shared/domain";

export interface ImportKey {
  provider: "google" | "canvas";
  calendarExternalId: string;
  externalId: string;
}
/** An import as listed for the export: ids and the calendar's name only. */
export type ListedImport = ImportRecord & { calendarName: string };
export interface ImportRecord extends ImportKey {
  eventId: EventId | null;
  importedAt: Instant;
  icalUid: string | null;
}
