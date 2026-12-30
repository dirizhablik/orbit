import { z } from "zod";
import { guessForTitles, type GuessDeps } from "@/modules/area-guess/application";
import {
  dismissedNotices,
  getBasicsContext,
  type BasicsRepository,
} from "@/modules/basics/application";
import { basicsBusy } from "@/modules/basics/domain";
import {
  addDays,
  areaIdsOf,
  minuteOfDay,
  weekStartOf,
  type CalendarDay,
} from "@/modules/events/domain";
import { loadHistory, type HistoryDeps } from "@/modules/insights/application";
import { habitOccurrences, meSummary, nameMatches, slippingRows } from "@/modules/insights/domain";
import { calendarDays } from "@/modules/integrations/application/views";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  localDateAt,
  type Instant,
  type LocalDate,
  type UserId,
} from "@/modules/shared/domain";
import { busyRanges } from "@/modules/tasks/application/schedule";
import {
  fitNew,
  freeTime,
  matchEvent,
  MoodSchema,
  planDay,
  readQuestion,
  shouldI,
  UPCOMING_DAYS,
  WINDOW_DAYS_AHEAD,
  weekRecap,
  whenIsAllowed,
  type AssistantAnswer,
  type AssistantContext,
  type AssistantRequest,
} from "../domain";
import type { LanguageModel } from "./ports";

/** AI calls per user per local day; past it, rules only. */
export const AI_DAILY_CAP = 50;
/** fit_new's "last 6 weeks". */
const PAST_DAYS = 42;
const DAY_MS = 86_400_000;
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** A question, or (with `picker`) the free-time picker's slot and mood asked again. */
export const AskInputSchema = z
  .object({
    question: z.string().trim().min(1).max(500),
    picker: z.object({ slotStart: InstantSchema.nullable(), mood: MoodSchema }).strict().optional(),
  })
  .strict();

/** The answer, and which planner gave it (null for the unknown answer): the sheet lays it out by intent. */
export type AskAnswer = AssistantAnswer & { intent: AssistantRequest["intent"] | null };

export type AskDeps = GuessDeps & {
  profiles: ProfileRepository;
  basics: Pick<BasicsRepository, "log">;
  /** Null when the server has no AI set up. */
  model: LanguageModel | null;
  /** Everything the planners read, built once per question (`assistantContext`). */
  context: () => Promise<AssistantContext>;
};

const UNKNOWN: AssistantAnswer = {
  lines: ["I can't answer that yet. Try one of these:"],
  actions: [],
  misfits: [],
  picker: null,
};

/**
 * Answers a question about the user's time. The rules read it first; only when they can't, and
 * the server has AI, the user's switch is on and today's calls are under the cap, the AI reads it,
 * getting nothing but the question, the date and time, the zone and the area names. Either way
 * Orbit's planners decide. Logs how it was read, never the text.
 */
export async function ask(
  actor: Actor | null,
  input: unknown,
  deps: AskDeps,
  now: Instant,
): Promise<AskAnswer> {
  const { userId } = requireActor(actor);
  const parsed = AskInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid question");
  const { question, picker } = parsed.data;
  const ctx = await deps.context();
  const { zone } = ctx;
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  const nowMinute = minuteOfDay(now, today, zone);
  const weekday = new Date(Date.parse(today)).getUTCDay();

  let request: AssistantRequest | null = picker
    ? pickerRequest(picker, ctx, today)
    : readQuestion(question, { today, nowMinute, zone });
  let outcome: "rules" | "ai" = "rules";
  if (request === null && deps.model && (await aiAllowed(userId, today, deps))) {
    outcome = "ai";
    const reply = await deps.model
      .parseRequest(question, {
        today,
        weekday: WEEKDAY_NAMES[weekday]!,
        time: `${pad(Math.floor(nowMinute / 60))}:${pad(nowMinute % 60)}`,
        zone,
        areaNames: ctx.areas.filter((a) => a.archivedAt === null).map((a) => a.name),
      })
      .catch(() => null); // any failure is the rules' answer
    request = reply && whenIsAllowed(reply, today) ? reply : null;
  }
  // The log feeds the AI cap and patterns; losing one row never costs the user the answer.
  await deps.basics.log
    .add(userId, {
      kind: "ask",
      lifeAreaId: null,
      weekday,
      hour: Math.floor(nowMinute / 60),
      date: today,
      outcome,
    })
    .catch((error: unknown) =>
      deps.warn("assistant.log_failed", {
        code: error instanceof DomainError ? error.code : "unexpected",
      }),
    );
  if (request === null) return { ...UNKNOWN, intent: null };
  return { ...(await planFor(userId, request, ctx, deps)), intent: request.intent };
}

const pad = (n: number) => String(n).padStart(2, "0");

async function aiAllowed(userId: UserId, today: LocalDate, deps: AskDeps): Promise<boolean> {
  const profile = await deps.profiles.get(userId);
  if (!profile?.preferences.askOrbitAi) return false;
  const rows = await deps.basics.log.listSince(userId, today);
  const calls = rows.filter((r) => r.kind === "ask" && r.outcome === "ai" && r.date === today);
  return calls.length < AI_DAILY_CAP;
}

/** Free time again for the picker's slot (its start, in the zone) and mood. */
function pickerRequest(
  picker: NonNullable<z.infer<typeof AskInputSchema>["picker"]>,
  ctx: AssistantContext,
  today: LocalDate,
): AssistantRequest {
  const { slotStart, mood } = picker;
  const day = slotStart && (localDateAt(Date.parse(slotStart), ctx.zone) as LocalDate);
  const request: AssistantRequest = {
    intent: "free_time",
    when: day && slotStart ? { day, minute: minuteOfDay(slotStart, day, ctx.zone) } : null,
    mood,
    activity: null,
    timesPerWeek: null,
    minutes: null,
    eventRef: null,
  };
  return whenIsAllowed(request, today) ? request : { ...request, when: null };
}

async function planFor(
  userId: UserId,
  request: AssistantRequest,
  ctx: AssistantContext,
  deps: AskDeps,
): Promise<AssistantAnswer> {
  switch (request.intent) {
    case "free_time":
      return freeTime(request, ctx);
    case "plan_day":
      return planDay(request, ctx);
    case "week_recap":
      return weekRecap(ctx);
    case "fit_new":
      return fitNew(request, { ...ctx, activityAreaId: await activityArea(userId, request, deps) });
    case "should_i":
      return shouldI(request, ctx, await eventKey(request, ctx, deps));
  }
}

/** The area the user's own sorting gives the activity, for "Make it a habit"; guessed locally. */
async function activityArea(userId: UserId, request: AssistantRequest, deps: AskDeps) {
  if (!request.activity) return null;
  const guesses = await guessForTitles(
    userId,
    [{ id: "activity", title: request.activity, defaultLifeAreaId: null }],
    deps,
  );
  return guesses.get("activity")?.lifeAreaId ?? null;
}

/**
 * The calendar item the question names: among events not yet over, on the day asked about when
 * there are any. By shared words first, then by meaning with the local embedder.
 */
async function eventKey(request: AssistantRequest, ctx: AssistantContext, deps: AskDeps) {
  const ref = request.eventRef;
  if (!ref) return null;
  const nowMs = Date.parse(ctx.now);
  const byKey = new Map<string, { id: string; title: string; start: Instant }>();
  for (const i of ctx.days.flatMap((day) => day.timed)) {
    if (
      i.kind === "event" &&
      i.ref &&
      i.timing.kind === "timed" &&
      Date.parse(i.timing.end) > nowMs
    )
      byKey.set(i.key, { id: i.key, title: i.title, start: i.timing.start });
  }
  const all = [...byKey.values()];
  const day = request.when?.day ?? null;
  const onDay = all.filter((c) => localDateAt(Date.parse(c.start), ctx.zone) === day);
  const candidates = onDay.length > 0 ? onDay : all;
  const byWords = matchEvent(ref, candidates);
  if (byWords !== null || candidates.length === 0) return byWords;
  try {
    const [refVector, ...vectors] = await deps.embedder.embed([
      ref,
      ...candidates.map((c) => c.title),
    ]);
    const titles = new Map(candidates.map((c, i) => [c.id, vectors[i]!]));
    return matchEvent(ref, candidates, { ref: refVector!, titles });
  } catch (error) {
    deps.warn("assistant.embedder_unavailable", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return null;
  }
}

/**
 * The sheet's suggestion chips. The party chip names the next event in the coming 7 days that
 * looks social from the user's own data: its title names one of their people, or its area (or
 * "also" area) is one of their people's areas. No word list.
 */
export function askChips(ctx: AssistantContext): string[] {
  const nowMs = Date.parse(ctx.now);
  const personAreas = new Set(ctx.people.map((p) => p.lifeAreaId));
  const social = ctx.days
    .flatMap((day) => day.timed)
    .filter((i) => {
      if (i.kind !== "event" || i.ref === null || i.timing.kind !== "timed") return false;
      const start = Date.parse(i.timing.start);
      return (
        start >= nowMs &&
        start < nowMs + 7 * DAY_MS &&
        (ctx.people.some((p) => nameMatches(i.title, p.name)) ||
          areaIdsOf(i).some((a) => personAreas.has(a)))
      );
    })
    .sort((a, b) => Date.parse(startOf(a)) - Date.parse(startOf(b)))[0];
  return [
    "What should I do with my free time?",
    "Plan my day",
    "How is my week going?",
    ...(social ? [`Can I go to ${social.title}?`] : []),
    "Could I start something new?",
  ];
}

const startOf = (i: CalendarDay["timed"][number]) =>
  i.timing.kind === "timed" ? i.timing.start : "";

/**
 * Everything the planners read, from one History plus one calendar read over the 42 days before
 * today through `UPCOMING_DAYS` after, in the profile zone. Busy time is events plus placed meals
 * and walks, ahead (`busy`) and behind (`pastBusy`).
 */
export async function assistantContext(
  actor: Actor | null,
  now: Instant,
  deps: HistoryDeps,
): Promise<AssistantContext> {
  const { userId } = requireActor(actor);
  const [h, profile] = await Promise.all([loadHistory(actor, now, deps), getProfile(actor, deps)]);
  const { zone, today } = h;
  const range = { from: addDays(today, -PAST_DAYS), to: addDays(today, UPCOMING_DAYS) };
  const [{ days }, basics, dismissed] = await Promise.all([
    calendarDays(userId, range, now, zone, deps),
    getBasicsContext(actor, range, deps),
    dismissedNotices(actor, today, deps),
  ]);
  const busyOf = (some: CalendarDay[]) => [
    ...busyRanges(some),
    ...basicsBusy(some, basics, zone, now),
  ];
  const ahead = days.filter((day) => day.date >= today);
  const me = meSummary(h);
  const windowFrom = weekStartOf(today, profile.preferences.weekStartsOn);
  const windowTo = addDays(today, WINDOW_DAYS_AHEAD);
  return {
    now,
    zone,
    timeFormat: profile.preferences.timeFormat,
    weekStartsOn: profile.preferences.weekStartsOn,
    days: ahead.filter((day) => day.date < addDays(today, 8)),
    busy: busyOf(ahead),
    pastBusy: busyOf(days.filter((day) => day.date < today)),
    basics,
    tasks: h.open,
    slipping: slippingRows(h, new Set(dismissed)),
    people: h.people,
    habits: h.habits,
    areas: h.areas,
    me: { lead: me.lead, bars: me.bars, goals: me.goals },
    windowDays: days.filter((day) => day.date >= windowFrom && day.date <= windowTo),
    habitDoneThisWeek: Object.fromEntries(
      h.habits.map((habit) => [
        habit.id,
        habitOccurrences(habit, h.past, h.checkoffs).filter((d) => d >= windowFrom && d <= today)
          .length,
      ]),
    ),
    activityAreaId: null,
  };
}
