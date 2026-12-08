import type { EventTiming } from "@/modules/events/domain/event";
import type { CalendarSourceId, EventId, TaskId } from "@/modules/shared/domain";
import type { TaskDeadline, TaskStatus } from "@/modules/tasks/domain";

/** A Google or Canvas event mapped to Orbit's shape; ids and sync bookkeeping live beside it. */
export interface ImportedEventDraft {
  timing: EventTiming;
  title: string;
  notes: string | null;
  location: string | null;
  busy: boolean;
}

/** A Canvas assignment mapped to Orbit's shape, before it is stored. */
export interface SyncedTaskDraft {
  externalId: string;
  title: string;
  due: TaskDeadline | null;
}

/** Stage 2's synced event, still read by the calendar read path until Stage 3b's Task 8 replaces it. */
export type StoredEvent = ImportedEventDraft & {
  externalId: string;
  icalUid: string | null;
  etag: string | null;
  cancelled: boolean;
  id: EventId;
  calendarSourceId: CalendarSourceId;
  source: "google" | "canvas";
};

export type StoredTask = SyncedTaskDraft & {
  id: TaskId;
  calendarSourceId: CalendarSourceId;
  status: TaskStatus;
};
