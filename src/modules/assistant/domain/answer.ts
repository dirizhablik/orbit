import type { BasicsContext } from "@/modules/basics/domain";
import type { CalendarDay, EventRef } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import type { MeSummary, SlippingRow } from "@/modules/insights/domain";
import type { LifeArea, Person } from "@/modules/life-areas/domain";
import type {
  Instant,
  InstantRange,
  LifeAreaId,
  TaskId,
  TimeFormat,
  TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import type { Mood } from "./request";

export type NewEvent = {
  title: string;
  start: Instant;
  end: Instant;
  lifeAreaId: LifeAreaId | null;
};

/** The most writes one tap applies (the batch action's limit): a plan books no more tasks. */
export const MAX_TAP_WRITES = 20;

/**
 * An open task's block to book. `end` and `lifeAreaId` are for the preview only; the server sets
 * the block's length from the task's estimate.
 */
export type TaskBooking = {
  taskId: TaskId;
  title: string;
  start: Instant;
  end: Instant;
  lifeAreaId: LifeAreaId | null;
};

/**
 * One tap in an answer: a preview the sheet applies through the existing editor actions, with Undo.
 * `detail` is the optional "why" under it (a free-time idea's reason).
 */
export type AssistantAction = {
  label: string;
  detail?: string;
  /**
   * Indexes of the other actions in the same answer that this one must be applied with, directly or
   * through them, in the order they apply (dependencies first), before this one (check-proposals.ts).
   */
  needs?: number[];
} & (
  | { kind: "add_event"; event: NewEvent }
  | { kind: "add_events"; events: NewEvent[] }
  /** `target` is the calendar item's ref, so a single occurrence of a series can be edited. */
  /** `itemKey` is the calendar item's key (calendar.ts), so its later edits can stale the Undo. */
  | {
      kind: "edit_event";
      target: EventRef;
      itemKey: string;
      start: Instant;
      end: Instant;
      /** For the preview: the event's title and area, and where it is now. */
      title: string;
      lifeAreaId: LifeAreaId | null;
      was: { start: Instant; end: Instant };
    }
  /**
   * "Skip it" for an event made in Orbit: cancels it and adds the follow-up Inbox task when there
   * is one, one Undo.
   */
  | {
      kind: "cancel_event";
      target: EventRef;
      itemKey: string;
      /** The event's current time for the preview; null when it isn't timed. */
      was: { start: Instant; end: Instant } | null;
      followUp: { title: string; lifeAreaId: LifeAreaId | null } | null;
    }
  /**
   * Gives an open task its block (scheduleTaskAction), so the task leaves the Inbox instead of
   * being copied into a second, unlinked event.
   */
  | ({ kind: "schedule_task" } & TaskBooking)
  /** "Add all": books every task's block at once, one Undo. */
  | { kind: "schedule_tasks"; tasks: TaskBooking[] }
  | { kind: "add_task"; title: string; lifeAreaId: LifeAreaId | null }
  | { kind: "create_habit"; title: string; lifeAreaId: LifeAreaId; timesPerWeek: number }
  | { kind: "open"; href: "/me" }
);

/** How many writes an action makes when applied: what `MAX_TAP_WRITES` counts. */
export function writesOf(action: AssistantAction): number {
  switch (action.kind) {
    case "cancel_event":
      return action.followUp ? 2 : 1;
    case "add_events":
      return action.events.length;
    case "schedule_tasks":
      return action.tasks.length;
    case "open":
      return 0;
    default:
      return 1;
  }
}

/** One named version of an answer (a choice between different days), checked on its own. */
export type AnswerPlan = {
  name: string;
  actions: AssistantAction[];
  misfits: { title: string; why: string }[];
};

/** Plan `n` of an answer: `plans[n]` when it has versions, else its top level, unnamed. */
export function planAt(
  answer: Pick<AssistantAnswer, "actions" | "misfits"> & { plans: readonly AnswerPlan[] },
  n: number,
): { name: string | null; actions: AssistantAction[]; misfits: { title: string; why: string }[] } {
  return answer.plans[n] ?? { name: null, actions: answer.actions, misfits: answer.misfits };
}

/** A free stretch of time, half-open `[start, end)`. */
export type FreeSlot = { start: Instant; end: Instant };

export type AssistantAnswer = {
  /** A few templated sentences, each from the user's data. */
  lines: string[];
  actions: AssistantAction[];
  /** What was considered but doesn't fit, and why. */
  misfits: { title: string; why: string }[];
  /**
   * The free-time picker (free_time only): the chosen slot, the mood, and the slots to choose from
   * (the "Time" group). `slot` is null when there is no free stretch at all.
   */
  picker: { slot: FreeSlot | null; mood: Mood; slots: FreeSlot[] } | null;
};

/** How far ahead `AssistantContext.busy` reaches, in local days from today. */
export const UPCOMING_DAYS = 28;

/** Everything the planners read, as plain data; built once per question by the caller. */
export type AssistantContext = {
  /** The clock, read once by the caller. */
  now: Instant;
  /** The profile's zone: every day and wall time is read in it. */
  zone: TimeZoneId;
  /** The profile's clock style, for times in answer lines. */
  timeFormat: TimeFormat;
  /** The profile's week start: fit_new's "next week" starts on it. */
  weekStartsOn: "monday" | "sunday";
  /** The local days today through today + 7 in `zone`: timed and all-day events and dues. */
  days: CalendarDay[];
  /**
   * What a slot must not land on: busy events, placed meals and walks over the `UPCOMING_DAYS`
   * local days from today (longer than `days`, so fit_new's tries 2–4 weeks out are checked too).
   */
  busy: InstantRange[];
  /** The same as `busy`, over the 42 local days before today (fit_new's last 6 weeks). */
  pastBusy: InstantRange[];
  /** Routine, places, walks and meal overrides over `days` (basicsOfDay, offRanges). */
  basics: BasicsContext;
  /** Every open task, Orbit and Canvas, with due and estimate; the Inbox is those that needsTime. */
  tasks: Task[];
  /** Today's Slipping rows (slippingRows), most overdue first. */
  slipping: SlippingRow[];
  /** The user's people (whose names make an idea social). */
  people: Person[];
  habits: Habit[];
  /**
   * The local days from the start of this week through today + `WINDOW_DAYS_AHEAD`, past days
   * included: what the AI snapshot reads (ask-snapshot.ts).
   */
  windowDays: CalendarDay[];
  /** Per habit id, its occurrences (events and check-offs) in the current week up to today. */
  habitDoneThisWeek: Record<string, number>;
  /** Every area, archived ones included. */
  areas: LifeArea[];
  /** This week from Me (meSummary): the lead, hours per area and habit goals. */
  me: Pick<MeSummary, "lead" | "bars" | "goals">;
  /** The area `guessAreas` gives `request.activity` (fit_new's habit); null without one. */
  activityAreaId: LifeAreaId | null;
};
