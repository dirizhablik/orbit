import { z } from "zod";
import { addDays, type CalendarDay, type Undo } from "@/modules/events/domain";
import type { EditDeps } from "@/modules/events/application/ports";
import { basicsBusy, slotEndMinute } from "@/modules/basics/domain";
import { getBasicsContext, type BasicsDeps } from "@/modules/basics/application";
import { calendarDays } from "@/modules/integrations/application/views";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import { assignSlots } from "@/modules/planning/domain";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, requireOwned } from "@/modules/shared/application";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  TaskIdSchema,
  canonicalInstant,
  localDateAt,
  type EventId,
  type Instant,
  type InstantRange,
  type LocalDate,
  type TaskId,
} from "@/modules/shared/domain";
import {
  byUrgency,
  isOpenTask,
  missedStart,
  needsTime,
  pastDue,
  taskAreaId,
  taskLength,
  type Task,
} from "../domain";
import type { TaskDeps } from "./task-repository";

const ScheduleSchema = z.object({ taskId: TaskIdSchema, start: InstantSchema });
const invalid = (message: string) => new DomainError("validation_failed", message);
const MINUTE_MS = 60_000;

/** Gives a task a block on the calendar: a new event, or a new time for a missed block. */
export async function scheduleTask(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps & EditDeps & Pick<IntegrationDeps, "sources">,
  now: Instant,
): Promise<{ id: EventId; undo: Undo }> {
  const owner = requireActor(actor);
  const { userId } = owner;
  const parsed = ScheduleSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid schedule");
  const { taskId, start } = parsed.data;
  const task = await deps.tasks.get(userId, taskId);
  if (task === null) throw new DomainError("not_found", "Task not found");
  if (!isOpenTask(task)) throw invalid("This task is closed");
  if (task.block !== null && missedStart(task, now) === null) throw invalid("Already scheduled");

  const { timeZone } = await getProfile(actor, deps);
  const end = canonicalInstant(Date.parse(start) + taskLength(task) * MINUTE_MS);
  const timing = { kind: "timed" as const, start, end, timeZone };

  if (task.block !== null) {
    const row = requireOwned(owner, await deps.events.get(task.block.eventId));
    if (row.taskId !== task.id) throw new DomainError("not_found", "Resource not found");
    const old = row.timing;
    await deps.events.update(userId, row.id, { timing });
    return { id: row.id, undo: { kind: "patch", eventId: row.id, fields: { timing: old } } };
  }

  const [areas, sources] = await Promise.all([deps.areas.list(userId), deps.sources.list(userId)]);
  const source = sources.find((s) => s.id === task.calendarSourceId) ?? null;
  const id = deps.events.newId();
  await deps.events.insert(userId, {
    id,
    title: task.title,
    timing,
    lifeAreaId: taskAreaId(task, source, areas),
    alsoLifeAreaId: null,
    areaGuess: null,
    areaSetByUser: false,
    busy: true,
    cancelled: false,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    notes: null,
    location: null,
    meetingLink: null,
    taskId,
  });
  return { id, undo: { kind: "delete", eventId: id } };
}

/** Every timed, busy event on the 15 local days from today; the extra day covers a late slot. */
export function busyRanges(days: readonly CalendarDay[]): InstantRange[] {
  const seen = new Map<string, InstantRange>();
  for (const { timed } of days) {
    for (const item of timed) {
      if (item.kind === "event" && item.busy && item.timing.kind === "timed") {
        seen.set(item.key, { start: item.timing.start, end: item.timing.end });
      }
    }
  }
  return [...seen.values()];
}

/**
 * The Inbox: Orbit tasks that need a time, and a suggested slot for them and for Canvas tasks
 * (one urgency order; none for a past-due Canvas task);
 * `canvas` is every open Canvas task, for the Due rows' cards and Schedule.
 */
export async function getTaskList(
  actor: Actor | null,
  now: Instant,
  deps: TaskDeps & Pick<IntegrationDeps, "sources" | "items" | "events"> & BasicsDeps,
): Promise<{
  needsTime: Task[];
  slots: Record<TaskId, Instant | null>;
  canvas: Task[];
  count: number;
}> {
  const { userId } = requireActor(actor);
  const { timeZone: zone } = await getProfile(actor, deps);
  const from = localDateAt(Date.parse(now), zone) as LocalDate;
  const range = { from, to: addDays(from, 15) };
  const [open, { days }, ctx] = await Promise.all([
    deps.tasks.listOpen(userId),
    calendarDays(userId, range, now, zone, deps),
    getBasicsContext(actor, range, deps),
  ]);
  const waiting = open.filter((t) => needsTime(t, now)).sort(byUrgency);
  const orbit = waiting.filter((t) => t.source === "orbit");
  // One urgency order across sources, so a dated Canvas task beats an undated one of yours. A
  // past-due Canvas task gets no slot: the feed can't say it was submitted, and no list shows it.
  const slotted = waiting.filter((t) => t.source === "orbit" || !pastDue(t, now));
  const slots = assignSlots(slotted, {
    busy: [...busyRanges(days), ...basicsBusy(days, ctx, zone, now)],
    now,
    zone,
    minutesOf: taskLength,
    endMinute: slotEndMinute(ctx.routine),
  });
  return {
    needsTime: orbit,
    slots: Object.fromEntries([...slots].map(([t, start]) => [t.id, start])) as Record<
      TaskId,
      Instant | null
    >,
    canvas: open.filter((t) => t.source === "canvas"),
    count: orbit.length,
  };
}

/** The Inbox tab's badge: getTaskList's count without the calendar read. */
export async function countInbox(
  actor: Actor | null,
  now: Instant,
  deps: Pick<TaskDeps, "tasks">,
): Promise<number> {
  const { userId } = requireActor(actor);
  const open = await deps.tasks.listOpen(userId);
  return open.filter((t) => t.source === "orbit" && needsTime(t, now)).length;
}
