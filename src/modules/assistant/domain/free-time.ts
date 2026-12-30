import { offRanges } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant } from "@/modules/events/domain";
import { nameMatches } from "@/modules/insights/domain";
import {
  canonicalInstant,
  dayLabel,
  formatClock,
  formatDuration,
  localDateAt,
  type Instant,
  type InstantRange,
  type LifeAreaId,
  type LocalDate,
  type TaskId,
} from "@/modules/shared/domain";
import {
  byUrgency,
  dueText,
  needsTime,
  pastDue,
  taskAreaId,
  taskLength,
} from "@/modules/tasks/domain";
import type { AssistantAction, AssistantAnswer, AssistantContext, FreeSlot } from "./answer";
import type { AssistantRequest, Mood } from "./request";

const MINUTE_MS = 60_000;
/** The shortest stretch worth offering. */
const MIN_FREE_MINUTES = 45;
/** How many slots the picker's "Time" group shows (plus the chosen one when it's later). */
const SLOT_CHOICES = 6;
const DAYS_AHEAD = 7;

const minutesOf = (r: FreeSlot) => (Date.parse(r.end) - Date.parse(r.start)) / MINUTE_MS;
const plus = (at: Instant, minutes: number) =>
  canonicalInstant(Date.parse(at) + minutes * MINUTE_MS);

/**
 * Free stretches of `minMinutes` or more over the next `days` local days, outside the routine's
 * off hours (so each day starts at the usual wake), never before now (rounded up to 15 minutes).
 * `busy` defaults to the context's.
 */
export function freeStretches(
  ctx: AssistantContext,
  opts: { days: number; minMinutes: number; busy?: InstantRange[] },
): FreeSlot[] {
  const step = 15 * MINUTE_MS;
  const nowMs = Math.ceil(Date.parse(ctx.now) / step) * step;
  const today = localDateAt(Date.parse(ctx.now), ctx.zone) as LocalDate;
  // A day's awake wall minutes: the gaps between its off ranges.
  const awakeMinutes: Array<[number, number]> = [];
  let edge = 0;
  const ends: Array<[number, number]> = [...offRanges(ctx.basics.routine), [1440, 1440]];
  for (const [from, to] of ends) {
    if (from > edge) awakeMinutes.push([edge, from]);
    edge = to;
  }
  // Awake stretches as instants; one running past midnight (a night shift) stays one stretch.
  const awake: Array<[number, number]> = [];
  for (let i = 0; i < opts.days; i++) {
    const date = addDays(today, i);
    for (const [a, b] of awakeMinutes) {
      const from = Date.parse(wallTimeToInstant(date, a, ctx.zone));
      const to = Date.parse(wallTimeToInstant(date, b, ctx.zone));
      const last = awake.at(-1);
      if (last && last[1] === from) last[1] = to;
      else awake.push([from, to]);
    }
  }
  const busy = (opts.busy ?? ctx.busy)
    .map((r) => ({ start: Date.parse(r.start), end: Date.parse(r.end) }))
    .sort((a, b) => a.start - b.start);
  const out: FreeSlot[] = [];
  const push = (from: number, to: number) => {
    if (to - from >= opts.minMinutes * MINUTE_MS) {
      out.push({ start: canonicalInstant(from), end: canonicalInstant(to) });
    }
  };
  for (const [start, to] of awake) {
    let from = Math.max(nowMs, start);
    for (const b of busy) {
      if (b.start >= to) break;
      if (b.end <= from) continue;
      push(from, b.start);
      from = Math.max(from, b.end);
    }
    push(from, to);
  }
  return out;
}

/** Free stretches of 45 minutes or more over the next 7 local days. */
const freeSlots = (ctx: AssistantContext) =>
  freeStretches(ctx, { days: DAYS_AHEAD, minMinutes: MIN_FREE_MINUTES });

/** The asked time's stretch from that time, else the next one after it; the first without one. */
function chooseSlot(slots: FreeSlot[], request: AssistantRequest, ctx: AssistantContext) {
  const { when } = request;
  if (when === null || (when.day === null && when.minute === null)) return slots[0] ?? null;
  const day = when.day ?? (localDateAt(Date.parse(ctx.now), ctx.zone) as LocalDate);
  const asked = Date.parse(wallTimeToInstant(day, when.minute ?? 0, ctx.zone));
  return (
    slots
      .map((s) => ({ start: canonicalInstant(Math.max(Date.parse(s.start), asked)), end: s.end }))
      .find((s) => minutesOf(s) >= MIN_FREE_MINUTES) ?? null
  );
}

type Source = "habit" | "person" | "task" | "rest" | "walk";
type Idea = {
  source: Source;
  title: string;
  minutes: number;
  why: string;
  lifeAreaId: LifeAreaId | null;
  /** Names one of the user's people, or is a Slipping person. */
  social: boolean;
  /** Urgency before mood: see `score`. */
  base: number;
  taskId?: TaskId;
};

export const daysSince = (days: number) => `${days} ${days === 1 ? "day" : "days"} since`;

/** Every idea Orbit could offer, from the user's data, plus rest and a walk. */
function ideas(ctx: AssistantContext, slot: FreeSlot): Idea[] {
  const named = (title: string) => ctx.people.some((p) => nameMatches(title, p.name));
  // A check-off-only habit isn't kept by an event, so booking one wouldn't count.
  const fromSlipping = ctx.slipping
    .filter((r) => !r.checkoffOnly)
    .map((r): Idea => {
      const isPerson = r.id.startsWith("slip:person:");
      return {
        source: isPerson ? "person" : "habit",
        title: r.title,
        minutes: r.minutes,
        why: daysSince(r.days),
        lifeAreaId: r.areaId,
        social: isPerson || named(r.title),
        base: 3,
      };
    });
  const soon = plus(ctx.now, 2 * 24 * 60);
  const fromTasks = ctx.tasks
    // The Inbox and Canvas tasks needing time; a past-due Canvas task can't be done late.
    .filter((t) => needsTime(t, ctx.now) && !(t.source === "canvas" && pastDue(t, ctx.now)))
    .sort(byUrgency)
    .map((t): Idea => ({
      source: "task",
      title: t.title,
      minutes: taskLength(t),
      why: dueText(t, ctx.now, ctx.zone) ?? "In your Inbox",
      lifeAreaId: taskAreaId(t, null, ctx.areas),
      social: named(t.title),
      base: t.due === null ? 2 : pastDue(t, soon) ? 5 : 4,
      taskId: t.id,
    }));

  const slotDate = localDateAt(Date.parse(slot.start), ctx.zone);
  const timed = ctx.days
    .filter((day) => day.date === slotDate)
    .flatMap((day) => day.timed)
    .flatMap(({ title, busy, timing: t }) =>
      t.kind === "timed"
        ? [{ title, busy, start: Date.parse(t.start), end: Date.parse(t.end) }]
        : [],
    );
  const next = timed
    .filter((item) => item.start >= Date.parse(slot.end))
    .sort((a, b) => a.start - b.start)[0];
  const before = timed
    .filter((item) => item.busy && item.end <= Date.parse(slot.start))
    .reduce((sum, item) => sum + (item.end - item.start) / MINUTE_MS, 0);
  const clock = (at: Instant) => formatClock(at, ctx.zone, ctx.timeFormat);
  const rest: Idea = {
    source: "rest",
    title: "Rest, phone away",
    minutes: 30,
    why: next
      ? `${next.title} is next, at ${clock(canonicalInstant(next.start))}.`
      : "Nothing else is planned after it.",
    lifeAreaId: null,
    social: false,
    base: 1,
  };
  const walk: Idea = {
    source: "walk",
    title: "Walk outside",
    minutes: 20,
    why: before > 0 ? `${formatDuration(before)} planned before it.` : "A short break outside.",
    lifeAreaId: null,
    social: false,
    base: 1,
  };
  return [...fromSlipping, ...fromTasks, rest, walk];
}

/**
 * How well an idea suits the mood: urgency first (`base`: a task due within 2 days 5, any other
 * due task 4, a Slipping habit or person 3, an Inbox task without a due 2, rest and a walk 1),
 * then the mood moves it:
 * - focus: tasks +5, Slipping habits +2, everything else -2;
 * - low: rest and a walk +5, anything 30 minutes or shorter +2, tasks (work you owe) -4;
 * - social: Slipping people and items naming one of your people +6, everything else -2;
 * - any: no change.
 * Ties keep the order above: Slipping, then tasks by urgency, then rest, then a walk.
 */
function score(idea: Idea, mood: Mood): number {
  switch (mood) {
    case "focus":
      return idea.base + (idea.source === "task" ? 5 : idea.source === "habit" ? 2 : -2);
    case "low":
      return (
        idea.base +
        (idea.source === "rest" || idea.source === "walk" ? 5 : 0) +
        (idea.minutes <= 30 ? 2 : 0) +
        (idea.source === "task" ? -4 : 0)
      );
    case "social":
      return idea.base + (idea.social ? 6 : -2);
    case "any":
      return idea.base;
  }
}

const MOOD_LINE: Record<Mood, string> = {
  any: "",
  focus: " This is the most useful way to spend it.",
  low: " Low energy is fine. None of these ask much of you.",
  social: " This is what's social.",
};

function actionFor(idea: Idea, start: Instant): AssistantAction {
  const end = plus(start, idea.minutes);
  return idea.taskId
    ? {
        label: "Add",
        detail: idea.why,
        kind: "schedule_task",
        taskId: idea.taskId,
        title: idea.title,
        start,
        end,
        lifeAreaId: idea.lifeAreaId,
      }
    : {
        label: "Add",
        detail: idea.why,
        kind: "add_event",
        event: { title: idea.title, start, end, lifeAreaId: idea.lifeAreaId },
      };
}

/** "What should I do with my free time?": three ideas for a free slot and a mood, and misfits. */
export function freeTime(request: AssistantRequest, ctx: AssistantContext): AssistantAnswer {
  const mood = request.mood ?? "any";
  const all = freeSlots(ctx);
  const slot = chooseSlot(all, request, ctx);
  if (slot === null) {
    return {
      lines: [`There's no free stretch of ${MIN_FREE_MINUTES} minutes in the next 7 days.`],
      actions: [],
      misfits: [],
      picker: { slot: null, mood, slots: all.slice(0, SLOT_CHOICES) },
    };
  }
  const slots = all.slice(0, SLOT_CHOICES);
  // An asked slot can start inside a stretch past the first few; show that stretch too.
  const chosen = all.find((s) => s.end === slot.end)!;
  if (!slots.includes(chosen)) slots.push(chosen);

  const room = minutesOf(slot);
  const ranked = ideas(ctx, slot)
    .map((idea, i) => ({ idea, i, score: score(idea, mood) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.idea);
  const clock = (at: Instant) => formatClock(at, ctx.zone, ctx.timeFormat);
  return {
    lines: [
      `${dayLabel(slot.start, ctx.now, ctx.zone)}, ${clock(slot.start)} to ${clock(slot.end)} is free.${MOOD_LINE[mood]}`,
    ],
    actions: ranked
      .filter((idea) => idea.minutes <= room)
      .slice(0, 3)
      .map((idea) => actionFor(idea, slot.start)),
    misfits: ranked
      .filter((idea) => idea.minutes > room)
      .slice(0, 3)
      .map((idea) => ({
        title: idea.title,
        why: `Needs ${formatDuration(idea.minutes)}, you have ${formatDuration(room)}`,
      })),
    picker: { slot, mood, slots },
  };
}
