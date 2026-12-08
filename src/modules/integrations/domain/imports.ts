import type { EventId, Instant } from "@/modules/shared/domain";

export interface ImportKey {
  provider: "google" | "canvas";
  calendarExternalId: string;
  externalId: string;
}
export interface ImportRecord extends ImportKey {
  eventId: EventId | null;
  importedAt: Instant;
  icalUid: string | null;
}
