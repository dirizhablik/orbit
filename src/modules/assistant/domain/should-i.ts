import { basicsOfDay, bedMinute, placeOf, walkBetween } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, type CalendarDay } from "@/modules/events/domain";
import { nameMatches } from "@/modules/insights/domain";
import {
  canonicalInstant,
  formatClock,
  formatDuration,
  localDateAt,
  whenText,
  type LocalDate,
} from "@/modules/shared/domain";
import { dueText, needsTime, pastDue } from "@/modules/tasks/domain";
import type { AssistantAction, AssistantAnswer, AssistantContext } from "./answer";
import { daysSince } from "./free-time";
import type { AssistantRequest } from "./request";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const SLEEP_MS = 7 * HOUR_MS;
const GRID_MS = 15 * MINUTE_MS;
const TIGHT_MS = 30 * MINUTE_MS;

/**
 * "Can I go to the party Saturday?" for the calendar item with key `eventKey` (matchEvent's pick).
 * Verdict first, then reasons (what's tight before it, what's next, sleep, the walk home, dues,
 * meals it moves, Slipping). Weighing: keeping 7h of sleep before the morning (the routine's
 * wake-up, or an earlier commitment that morning) bounds the end; "I'd skip it." when that leaves
 * less than half the event, or when it's bounded and a due within a day still needs time.
 */
export function shouldI(
  request: AssistantRequest,
  ctx: AssistantContext,
  eventKey: string | null,
): AssistantAnswer {
  const item = ctx.days.flatMap((day) => day.timed).find((i) => i.key === eventKey);
  if (!item || item.timing.kind !== "timed" || item.ref === null) {
    const ref = request.eventRef ? `I can't find "${request.eventRef}" on your calendar. ` : "";
    return { lines: [`${ref}Which event do you mean?`], actions: [], misfits: [], picker: null };
  }
  const { zone, now, basics } = ctx;
  const { routine, places, walks } = basics;
  const start = Date.parse(item.timing.start);
  const end = Date.parse(item.timing.end);
  const clock = (ms: number) => formatClock(canonicalInstant(ms), zone, ctx.timeFormat);
  const startDate = localDateAt(start, zone) as LocalDate;
  const wallMs = (date: LocalDate, minute: number) =>
    Date.parse(wallTimeToInstant(date, minute, zone));
  const reasons: string[] = [];

  const others = ctx.days
    .flatMap((day) => day.timed)
    .flatMap((i) =>
      i.busy && i.key !== item.key && i.timing.kind === "timed"
        ? [{ title: i.title, start: Date.parse(i.timing.start), end: Date.parse(i.timing.end) }]
        : [],
    );
  // Tight before: something running into its start, or ending under 30 minutes before it.
  const before = others
    .filter((i) => i.start < start && i.end > start - TIGHT_MS)
    .sort((a, b) => b.end - a.end)[0];
  if (before) {
    reasons.push(
      before.end > start
        ? `It overlaps ${before.title}, until ${clock(before.end)}.`
        : `${before.title} ends at ${clock(before.end)}, just before it.`,
    );
  }
  const next = others.filter((i) => i.start >= end).sort((a, b) => a.start - b.start)[0];
  if (next && next.start < end + 24 * HOUR_MS) {
    reasons.push(
      `Next: ${next.title}, ${whenText(canonicalInstant(next.start), now, zone, ctx.timeFormat)}.`,
    );
  }

  // The morning after: the first wake-up after it starts, earlier if something starts first that day.
  let wake = wallMs(startDate, routine.up);
  if (wake <= start) wake = wallMs(addDays(startDate, 1), routine.up);
  const wakeDate = localDateAt(wake, zone);
  if (next && next.start < wake && localDateAt(next.start, zone) === wakeDate) wake = next.start;

  const here = placeOf(item, places);
  const home = places.find((p) => p.isHome);
  const walkMs =
    here && home && here.id !== home.id
      ? walkBetween(here.id, home.id, walks).minutes * MINUTE_MS
      : 0;
  const sleep = wake - end - walkMs;
  const bed = bedMinute(routine);
  const bedAt = bed >= 1440 ? wallMs(addDays(startDate, 1), bed - 1440) : wallMs(startDate, bed);
  if (sleep < SLEEP_MS) {
    const slept = formatDuration(Math.max(0, Math.round(sleep / MINUTE_MS)));
    reasons.push(`Ending at ${clock(end)}, you'd sleep ${slept} before ${clock(wake)}.`);
  } else if (end + walkMs > bedAt) {
    reasons.push(`It ends after your bedtime, ${clock(bedAt)}.`);
  }
  if (walkMs > 0) reasons.push(`It's a ${formatDuration(walkMs / MINUTE_MS)} walk home.`);

  const dueSoon = ctx.tasks.filter(
    (t) => !pastDue(t, canonicalInstant(start)) && pastDue(t, canonicalInstant(end + 24 * HOUR_MS)),
  );
  for (const t of dueSoon) {
    const due =
      t.due?.kind === "instant"
        ? `Due ${whenText(t.due.at, now, zone, ctx.timeFormat)}`
        : dueText(t, now, zone);
    reasons.push(`${t.title}: ${due}.`);
  }

  // Meals it moves: the day's meals planned with and without it.
  const day = ctx.days.find((dd) => dd.date === startDate);
  if (day) {
    const near = (offset: number) => ctx.days.find((dd) => dd.date === addDays(startDate, offset));
    const [prev, next] = [near(-1), near(1)];
    // With and without the item, on its day and on the neighbours the nights are planned around.
    const mealStarts = (keep: (i: CalendarDay["timed"][number]) => boolean) => {
      const only = (d: CalendarDay) => ({ ...d, timed: d.timed.filter(keep) });
      const around = { prev: prev && only(prev), next: next && only(next) };
      return new Map(
        basicsOfDay(only(day), basics, zone, now, around).flatMap((b) =>
          b.kind === "meal" ? [[b.name, "start" in b ? b.start : null] as const] : [],
        ),
      );
    };
    const without = mealStarts((i) => i.key !== item.key);
    const moved = [...mealStarts(() => true)]
      .filter(([name, at]) => without.get(name) !== at)
      .map(([name]) => name);
    if (moved.length > 0) reasons.push(`It moves ${moved.join(" and ")}.`);
  }

  for (const row of ctx.slipping) {
    if (row.areaId === item.lifeAreaId || nameMatches(item.title, row.label)) {
      reasons.push(`${row.label}: ${daysSince(row.days)}.`);
    }
  }

  const limitedEnd =
    sleep < SLEEP_MS ? Math.floor((wake - SLEEP_MS - walkMs) / GRID_MS) * GRID_MS : null;
  const skip =
    limitedEnd !== null &&
    (limitedEnd - start < (end - start) / 2 || dueSoon.some((t) => needsTime(t, now)));
  const actions: AssistantAction[] = [];
  if (limitedEnd !== null && !skip) {
    actions.push({
      label: `Go from ${clock(start)} to ${clock(limitedEnd)}`,
      kind: "edit_event",
      target: item.ref,
      itemKey: item.key,
      start: item.timing.start,
      end: canonicalInstant(limitedEnd),
      title: item.title,
      lifeAreaId: item.lifeAreaId,
      was: { start: item.timing.start, end: item.timing.end },
    });
  }
  const followUp = { title: `Follow up: ${item.title}`, lifeAreaId: item.lifeAreaId };
  // An imported event is Orbit's own copy: deleting it leaves Google alone and it isn't re-imported.
  actions.push({
    label: "Skip it",
    kind: "cancel_event",
    target: item.ref,
    itemKey: item.key,
    was: { start: item.timing.start, end: item.timing.end },
    followUp,
  });
  const verdict = skip
    ? "I'd skip it."
    : limitedEnd !== null
      ? "You can, if you go late and leave early."
      : "You can.";
  return { lines: [verdict, ...reasons], actions, misfits: [], picker: null };
}
