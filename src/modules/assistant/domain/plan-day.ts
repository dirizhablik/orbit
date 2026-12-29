import { offRanges } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { findSlotOnDay } from "@/modules/planning/domain";
import {
  canonicalInstant,
  dateLabel,
  formatClock,
  formatDuration,
  localDateAt,
  localMidnightInstant,
  type Instant,
  type InstantRange,
  type LocalDate,
} from "@/modules/shared/domain";
import {
  byUrgency,
  needsTime,
  pastDue,
  taskAreaId,
  taskLength,
  type Task,
} from "@/modules/tasks/domain";
import {
  MAX_TAP_WRITES,
  type AssistantAction,
  type AssistantAnswer,
  type AssistantContext,
  type TaskBooking,
} from "./answer";
import type { AssistantRequest } from "./request";

const MINUTE_MS = 60_000;
/** A task due within this many days of the planned day is planned; later ones wait. */
const DUE_WITHIN_DAYS = 7;

/** Due soonest first, then undated tasks oldest first. */
function byDueThenOldest(a: Task, b: Task): number {
  if (a.due || b.due) return byUrgency(a, b);
  return Date.parse(a.createdAt) - Date.parse(b.createdAt) || byUrgency(a, b);
}

const tasksText = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/**
 * "Plan my day" / "Plan tomorrow": the Inbox's tasks (undated or due within 7 days; a past-due
 * Canvas task can't be done late), most urgent first, each take the day's first free half hour of
 * their length, outside the routine's off hours (from the asked time, and now), around `busy`
 * (events, meals, walks, nights) and the blocks placed before them. Each placed task is booked with
 * `schedule_task`; "Add all" books them all, so at most `MAX_TAP_WRITES` are placed.
 */
export function planDay(request: AssistantRequest, ctx: AssistantContext): AssistantAnswer {
  const today = localDateAt(Date.parse(ctx.now), ctx.zone) as LocalDate;
  const asked = request.when?.day ?? today;
  const day = asked > today ? asked : today;
  const off = offRanges(ctx.basics.routine);
  // The day's last awake minute: where the evening's off hours start, else midnight.
  const endMinute = off.find(([, to]) => to === 1440)?.[0] ?? 1440;
  const horizon = localMidnightInstant(addDays(day, DUE_WITHIN_DAYS + 1), ctx.zone);

  const tasks = ctx.tasks
    .filter(
      (t) =>
        needsTime(t, ctx.now) &&
        (t.due === null || pastDue(t, horizon)) &&
        !(t.source === "canvas" && pastDue(t, ctx.now)),
    )
    .sort(byDueThenOldest);
  if (tasks.length === 0) {
    return {
      lines: ["Nothing in your Inbox needs a time."],
      actions: [],
      misfits: [],
      picker: null,
    };
  }

  const busy: InstantRange[] = [...ctx.busy];
  const placed: TaskBooking[] = [];
  const misfits: AssistantAnswer["misfits"] = [];
  for (const t of tasks) {
    // "Add all" is one tap: past its limit, tasks wait for the next plan.
    if (placed.length === MAX_TAP_WRITES) {
      misfits.push({ title: t.title, why: `One plan books up to ${MAX_TAP_WRITES} tasks` });
      continue;
    }
    const minutes = taskLength(t);
    const start = findSlotOnDay({
      busy,
      minutes,
      date: day,
      fromMinute: request.when?.minute ?? 0,
      now: ctx.now,
      zone: ctx.zone,
      off,
    });
    if (start === null) {
      misfits.push({
        title: t.title,
        why: `Needs ${formatDuration(minutes)}, no free stretch that long is left`,
      });
      continue;
    }
    const end = canonicalInstant(Date.parse(start) + minutes * MINUTE_MS);
    busy.push({ start, end });
    placed.push({
      taskId: t.id,
      title: t.title,
      start,
      end,
      lifeAreaId: taskAreaId(t, null, ctx.areas),
    });
  }
  placed.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  const clock = (at: Instant) => formatClock(at, ctx.zone, ctx.timeFormat);
  const label = dateLabel(day, today);
  const dayEnd = wallTimeToInstant(day, endMinute, ctx.zone);
  const last = placed.at(-1);
  let line: string;
  if (!last) {
    line =
      Date.parse(ctx.now) >= Date.parse(dayEnd)
        ? `It's too late to plan today. Orbit plans until ${clock(dayEnd)}.`
        : `${label} has no room for ${tasks.length === 1 ? "your task" : `your ${tasks.length} tasks`}.`;
  } else {
    const what =
      placed.length === tasks.length
        ? tasksText(placed.length)
        : `${placed.length} of your ${tasks.length} tasks`;
    const fit = placed.length === 1 ? "fits" : "fit";
    line = `${label}, ${what} ${fit} between ${clock(placed[0]!.start)} and ${clock(last.end)}.`;
  }

  const actions: AssistantAction[] = [
    ...(placed.length > 1
      ? [{ label: "Add all", kind: "schedule_tasks" as const, tasks: placed }]
      : []),
    ...placed.map((b): AssistantAction => ({
      label: "Add",
      detail: `${clock(b.start)} to ${clock(b.end)}`,
      kind: "schedule_task",
      ...b,
    })),
  ];
  return { lines: [line], actions, misfits, picker: null };
}
