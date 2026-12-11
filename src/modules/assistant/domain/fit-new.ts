import { slotEndMinute } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, weekStartOf } from "@/modules/events/domain";
import {
  canonicalInstant,
  clockOfMinute,
  formatDuration,
  localDateAt,
  type LocalDate,
} from "@/modules/shared/domain";
import type { AssistantAction, AssistantAnswer, AssistantContext, NewEvent } from "./answer";
import type { AssistantRequest } from "./request";

const MINUTE_MS = 60_000;
const WEEKS = 6;
const AFTERNOON = 13 * 60;
const EVENING = 17 * 60;
const STEP = 30;
/** By `getUTCDay()`; tried Monday first. */
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

const weekdayOf = (date: LocalDate) => new Date(Date.parse(date)).getUTCDay();

/**
 * "Could I start bouldering twice a week?": for each weekday and each start on a 30-minute grid
 * from 1pm to the routine's slot end (evening starts first, so a tie keeps the evening), how many
 * of the last 6 weeks had the asked minutes free there (`pastBusy`). The best weekdays, one per
 * time a week, become the lines; the best one is tried 3 times from next week (weeks from Monday).
 */
export function fitNew(request: AssistantRequest, ctx: AssistantContext): AssistantAnswer {
  const minutes = request.minutes ?? 60;
  const times = request.timesPerWeek ?? 1;
  const today = localDateAt(Date.parse(ctx.now), ctx.zone) as LocalDate;
  const last = slotEndMinute(ctx.basics.routine) - minutes;
  const starts: number[] = [];
  for (let m = EVENING; m <= last; m += STEP) starts.push(m);
  for (let m = AFTERNOON; m < EVENING && m <= last; m += STEP) starts.push(m);
  const busy = ctx.pastBusy.map((r) => ({ start: Date.parse(r.start), end: Date.parse(r.end) }));
  const past = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(today, -i - 1));

  const best = MONDAY_FIRST.map((weekday) => {
    const dates = past.filter((date) => weekdayOf(date) === weekday);
    const freeWeeks = (minute: number) =>
      dates.filter((date) => {
        const start = Date.parse(wallTimeToInstant(date, minute, ctx.zone));
        const end = start + minutes * MINUTE_MS;
        return !busy.some((b) => b.start < end && start < b.end);
      }).length;
    return starts
      .map((minute) => ({ weekday, minute, weeks: freeWeeks(minute) }))
      .reduce<{ weekday: number; minute: number; weeks: number } | null>(
        (a, b) => (a && a.weeks >= b.weeks ? a : b),
        null,
      );
  })
    .flatMap((x) => (x !== null && x.weeks > 0 ? [x] : []))
    .sort((a, b) => b.weeks - a.weeks)
    .slice(0, times);

  const top = best[0];
  if (!top) {
    return {
      lines: [
        `None of the last ${WEEKS} weeks had ${formatDuration(minutes)} free on an afternoon or evening.`,
      ],
      actions: [],
      misfits: [],
      picker: null,
    };
  }
  const clock = (minute: number) => clockOfMinute(minute, ctx.timeFormat);
  const title = request.activity ?? "New activity";
  const nextWeek = addDays(weekStartOf(today, "monday"), 7);
  const first = addDays(nextWeek, (top.weekday + 6) % 7);
  const events = [0, 7, 14].map((offset): NewEvent => {
    const start = wallTimeToInstant(addDays(first, offset), top.minute, ctx.zone);
    return {
      title,
      start,
      end: canonicalInstant(Date.parse(start) + minutes * MINUTE_MS),
      lifeAreaId: ctx.activityAreaId,
    };
  });
  const actions: AssistantAction[] = [
    {
      label: `Try 3 ${WEEKDAYS[top.weekday]}s at ${clock(top.minute)}`,
      kind: "add_events",
      events,
    },
  ];
  if (request.activity !== null && ctx.activityAreaId !== null) {
    actions.push({
      label: "Make it a habit",
      kind: "create_habit",
      title: request.activity,
      lifeAreaId: ctx.activityAreaId,
      timesPerWeek: times,
    });
  }
  return {
    lines: [
      ...best.map(
        (b) =>
          `${WEEKDAYS[b.weekday]}s at ${clock(b.minute)}: free ${b.weeks} of the last ${WEEKS} weeks.`,
      ),
      `It would take ${formatDuration(minutes * times)} a week.`,
    ],
    actions,
    misfits: [],
    picker: null,
  };
}
