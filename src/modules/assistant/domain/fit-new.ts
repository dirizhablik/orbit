import { slotEndMinute } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, weekStartOf } from "@/modules/events/domain";
import {
  canonicalInstant,
  clockOfMinute,
  formatDuration,
  localDateAt,
  localMidnightInstant,
  type LocalDate,
} from "@/modules/shared/domain";
import {
  UPCOMING_DAYS,
  type AssistantAction,
  type AssistantAnswer,
  type AssistantContext,
  type NewEvent,
} from "./answer";
import type { AssistantRequest } from "./request";

const MINUTE_MS = 60_000;
const WEEKS = 6;
const AFTERNOON = 13 * 60;
const EVENING = 17 * 60;
const STEP = 30;
const TRIES = 3;
/** By `getUTCDay()`; tried Monday first (ties go to the earlier weekday). */
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

const weekdayOf = (date: LocalDate) => new Date(Date.parse(date)).getUTCDay();

/**
 * "Could I start bouldering twice a week?": for each weekday and each start on a 30-minute grid
 * from 1pm to the routine's slot end (evening starts first, so a tie keeps the evening), how many
 * of the last 6 weeks had the asked minutes free there (`pastBusy`). The best weekdays, one per
 * time a week, become the lines; the best one is tried on its next 3 dates from next week (the
 * user's week start) that are free in `busy`, within its 28 days.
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
  const name = WEEKDAYS[top.weekday]!;
  const at = clock(top.minute);
  // The top weekday from next week (the user's week start), skipping dates already busy then.
  const nextWeek = addDays(weekStartOf(today, ctx.weekStartsOn), 7);
  const weekStart = ctx.weekStartsOn === "monday" ? 1 : 0;
  const horizon = Date.parse(localMidnightInstant(addDays(today, UPCOMING_DAYS), ctx.zone));
  const upcoming = ctx.busy.map((r) => ({ start: Date.parse(r.start), end: Date.parse(r.end) }));
  const events: NewEvent[] = [];
  for (
    let date = addDays(nextWeek, (top.weekday - weekStart + 7) % 7);
    events.length < TRIES;
    date = addDays(date, 7)
  ) {
    const start = Date.parse(wallTimeToInstant(date, top.minute, ctx.zone));
    const end = start + minutes * MINUTE_MS;
    if (end > horizon) break;
    if (upcoming.some((b) => b.start < end && start < b.end)) continue;
    events.push({
      title,
      start: canonicalInstant(start),
      end: canonicalInstant(end),
      // activityAreaId is only a guess; createEvent guesses a null area and asks when unsure.
      lifeAreaId: null,
    });
  }
  const plural = (count: number) => `${count} ${name}${count === 1 ? "" : "s"}`;
  const actions: AssistantAction[] =
    events.length > 0
      ? [{ label: `Try ${plural(events.length)} at ${at}`, kind: "add_events", events }]
      : [];
  const short =
    events.length === TRIES
      ? []
      : [
          events.length === 0
            ? `No ${name} at ${at} is free in the next ${UPCOMING_DAYS / 7} weeks.`
            : `Only ${plural(events.length)} at ${at} ${events.length === 1 ? "is" : "are"} free in the next ${UPCOMING_DAYS / 7} weeks.`,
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
      ...short,
    ],
    actions,
    misfits: [],
    picker: null,
  };
}
