import type {
  CalendarSourceId,
  EventId,
  Instant,
  LifeAreaId,
  TaskId,
  LocalDate,
} from "@/modules/shared/domain";
import type { EventTiming } from "./event";
import type { RepeatRule } from "./recurrence";

/** An event as Orbit stores it: its own, whatever imported it. */
export interface StoredEvent {
  id: EventId;
  timing: EventTiming;
  title: string;
  notes: string | null;
  location: string | null;
  meetingLink: string | null;
  busy: boolean;
  cancelled: boolean;
  lifeAreaId: LifeAreaId | null;
  /** Extra areas the event counts for; never `lifeAreaId`, empty without it. */
  alsoLifeAreaIds: readonly LifeAreaId[];
  /** How sure Orbit's guess was; null when the user set the area. */
  areaGuess: "confident" | "unsure" | "none" | null;
  areaSetByUser: boolean;
  /** The task this event is the scheduled block of; set only by task scheduling, never by event edits. */
  taskId: TaskId | null;
  /** Series only. */
  rule: RepeatRule | null;
  /** Exceptions only: the series this row overrides. */
  recurringEventId: EventId | null;
  /** Exceptions only: the occurrence replaced; an instant for timed, a date for all-day. */
  originalStart: Instant | LocalDate | null;
  createdAt: Instant;
  updatedAt: Instant;
}

export interface EventOrigin {
  provider: "google" | "canvas";
  calendarName: string;
  calendarSourceId: CalendarSourceId | null;
}

/** The id is made by infrastructure (`EventRepository.newId`). */
export type NewEvent = Omit<StoredEvent, "createdAt" | "updatedAt">;
