import { z } from "zod";
import type { EditDeps } from "@/modules/events/application/ports";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { basicsBusy, slotEndMinute } from "@/modules/basics/domain";
import { getBasicsContext, type BasicsDeps } from "@/modules/basics/application";
import { calendarDays } from "@/modules/integrations/application/views";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import { findSlotOnDay } from "@/modules/planning/domain";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor } from "@/modules/shared/application";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  canonicalInstant,
  localDateAt,
  localMidnightInstant,
  rangesOverlap,
  type EventId,
  type Instant,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { isQuestion, readAddText, type AddDraft, type TaskUndo } from "../domain";
import { busyRanges, scheduleTask } from "./schedule";
import type { TaskDeps } from "./task-repository";

export type AddPlan =
  | { kind: "inbox" }
  | { kind: "slot"; start: Instant; end: Instant; overlaps: { title: string }[] }
  | { kind: "full" }
  | { kind: "past" }
  | { kind: "midnight" };

const MINUTE_MS = 60_000;

/** Where Enter would put a draft: its day's slot (and what it overlaps), or the Inbox. */
export async function planAdd(
  actor: Actor | null,
  draft: AddDraft,
  now: Instant,
  deps: TaskDeps & Pick<IntegrationDeps, "sources" | "items" | "events"> & BasicsDeps,
): Promise<AddPlan> {
  const { userId } = requireActor(actor);
  const { day, minute, minutes } = draft;
  if (day === null) return { kind: "inbox" };
  if (minute !== null && minute + minutes > 1440) return { kind: "midnight" };
  const { timeZone: zone } = await getProfile(actor, deps);
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  if (day < today) return { kind: "past" };

  // `to` is exclusive: the one local day.
  const range = { from: day, to: addDays(day, 1) };
  const [{ days }, ctx] = await Promise.all([
    calendarDays(userId, range, now, zone, deps),
    getBasicsContext(actor, range, deps),
  ]);
  const busy = [...busyRanges(days), ...basicsBusy(days, ctx, zone, now)];

  let start: Instant | null;
  if (minute !== null) {
    start = wallTimeToInstant(day, minute, zone);
    if (day === today && Date.parse(start) < Date.parse(now)) return { kind: "past" };
  } else {
    start = findSlotOnDay({
      busy,
      minutes,
      date: day,
      fromMinute: draft.searchFrom ?? 0,
      now,
      zone,
      endMinute: slotEndMinute(ctx.routine),
    });
    if (start === null) return { kind: "full" };
  }
  const slot = { start, end: canonicalInstant(Date.parse(start) + minutes * MINUTE_MS) };
  const overlaps = days
    .flatMap((d) => d.timed)
    .filter(
      (i) =>
        i.kind === "event" &&
        i.busy &&
        i.timing.kind === "timed" &&
        rangesOverlap(slot, { start: i.timing.start, end: i.timing.end }),
    )
    .map((i) => ({ title: i.title }));
  return { kind: "slot", ...slot, overlaps };
}

const AddFromBarSchema = z.object({
  text: z.string().trim().min(1).max(500),
  start: InstantSchema.optional(),
});

/**
 * The browser's start, if it is not before now, is on the read day (profile zone) and ends by that
 * day's midnight.
 */
function honoredStart(draft: AddDraft, start: Instant | undefined, zone: TimeZoneId, now: Instant) {
  if (start === undefined || draft.day === null) return null;
  const ms = Date.parse(start);
  if (ms < Date.parse(now)) return null;
  const midnight = Date.parse(localMidnightInstant(addDays(draft.day, 1), zone));
  if (localDateAt(ms, zone) !== draft.day || ms + draft.minutes * MINUTE_MS > midnight) return null;
  return start;
}

/**
 * Enter in the add bar: reads the text again (never trusting a browser draft), adds the task, and
 * for a slot its linked block, with one Undo. Anything that isn't a slot goes to the Inbox.
 */
export async function addFromBar(
  actor: Actor | null,
  input: unknown,
  deps: TaskDeps & EditDeps & Pick<IntegrationDeps, "sources" | "items" | "events"> & BasicsDeps,
  now: Instant,
): Promise<{
  id: TaskId;
  title: string;
  start: Instant | null;
  eventId: EventId | null;
  undo: TaskUndo;
}> {
  const { userId } = requireActor(actor);
  const parsed = AddFromBarSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid add");
  const { text } = parsed.data;
  if (isQuestion(text)) throw new DomainError("validation_failed", "A question, not a task");

  const [{ timeZone: zone }, areas] = await Promise.all([
    getProfile(actor, deps),
    deps.areas.list(userId),
  ]);
  const draft = readAddText(text, { now, zone, areas });
  let start = honoredStart(draft, parsed.data.start, zone, now);
  if (start === null) {
    const plan = await planAdd(actor, draft, now, deps);
    if (plan.kind === "slot") start = plan.start;
  }

  const id = deps.tasks.newId();
  const { title } = draft;
  await deps.tasks.insert(userId, {
    id,
    title,
    lifeAreaId: draft.lifeAreaId,
    estimateMinutes: draft.minutes,
    due: draft.due,
    status: "todo",
    completedAt: null,
    source: "orbit",
    createdAt: now,
  });
  if (start === null) {
    return { id, title, start, eventId: null, undo: { kind: "task_delete", taskId: id } };
  }
  try {
    const { id: eventId } = await scheduleTask(actor, { taskId: id, start }, deps, now);
    return { id, title, start, eventId, undo: { kind: "task_add_scheduled", taskId: id, eventId } };
  } catch (error) {
    // No transaction: take the task back so a failed save leaves nothing. A failed rollback leaves
    // an Inbox task, so the block's error is still the one reported.
    await deps.tasks.remove(userId, id).catch(() => {});
    throw error;
  }
}
