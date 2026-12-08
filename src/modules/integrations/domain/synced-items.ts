import type { EventTiming } from "@/modules/events/domain/event";
import type { CalendarSourceId, EventId, TaskId } from "@/modules/shared/domain";
import type { TaskDeadline, TaskStatus } from "@/modules/tasks/domain";

/** A provider event mapped to Orbit's shape, before it is stored. */
export interface SyncedEventDraft {
  externalId: string;
  icalUid: string | null;
  etag: string | null;
  timing: EventTiming;
  title: string;
  notes: string | null;
  location: string | null;
  busy: boolean;
  cancelled: boolean;
}

/** A Google event or occurrence mapped to Orbit's shape; ids and sync bookkeeping live in `GoogleItem`. */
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

export type StoredEvent = SyncedEventDraft & {
  id: EventId;
  calendarSourceId: CalendarSourceId;
  source: "google" | "canvas";
};

export type StoredTask = SyncedTaskDraft & {
  id: TaskId;
  calendarSourceId: CalendarSourceId;
  status: TaskStatus;
};
