import type { EventTiming } from "@/modules/events/domain/event";
import type { TaskDeadline } from "@/modules/tasks/domain";

/** A Google or Canvas event mapped to Orbit's shape; ids and sync bookkeeping live beside it. */
export interface ImportedEventDraft {
  timing: EventTiming;
  title: string;
  notes: string | null;
  location: string | null;
  meetingLink: string | null;
  busy: boolean;
}

/** A Canvas assignment mapped to Orbit's shape, before it is stored. */
export interface SyncedTaskDraft {
  externalId: string;
  title: string;
  due: TaskDeadline | null;
}
