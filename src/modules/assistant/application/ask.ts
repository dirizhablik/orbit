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
  canonicalInstant,
  InstantSchema,
  localDateAt,
  type Instant,
  type LocalDate,
  type UserId,
} from "@/modules/shared/domain";
import { busyRanges } from "@/modules/tasks/application/schedule";
import {
  AiReplySchema,
  buildSnapshot,
  checkProposals,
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
  plansOf,
  aiHistory,
  planAt,
  type AnswerPlan,
  type AssistantAnswer,
  type AssistantContext,
  type AssistantRequest,
  type SavedAnswer,
} from "../domain";
import { CAP_NOTE, FREE_TIME_CHIP } from "../domain/copy";
import type { AskChatRepository, LanguageModel } from "./ports";

/** AI calls per user per local day; past it, rules only. */
export const AI_DAILY_CAP = 50;
export { CAP_NOTE, FREE_TIME_CHIP };
const FALLBACK_NOTE = "Orbit's AI didn't answer, so here's the built-in answer.";
/** fit_new's "last 6 weeks". */
const PAST_DAYS = 42;
const DAY_MS = 86_400_000;

const Text = (max: number) => z.string().trim().min(1).max(max);
/** A question, or (with `picker`) the free-time picker asked again. */
export const AskInputSchema = z
  .object({
    question: Text(500),
    picker: z.object({ slotStart: InstantSchema.nullable(), mood: MoodSchema }).strict().optional(),
    /** The saved turn the picker answers again; only with `picker`. */
    turnId: z.string().uuid().optional(),
  })
  .strict()
  .refine((input) => input.turnId === undefined || input.picker !== undefined);

/**
 * The answer, and who gave it: a planner's intent, "ai", or null for the unknown answer. `note` is
 * the fallback or cap line; `asks` marks a question back.
 */
export type AskAnswer = AssistantAnswer & {
  intent: AssistantRequest["intent"] | "ai" | null;
  note: string | null;
  asks: boolean;
  /** Two or three versions, each checked alone (then `actions` and `misfits` are empty); else none. */
  plans: AnswerPlan[];
};

/** How the question was answered, in counts only: what the action logs. */
export type AskLog = {
  outcome: "ai" | "ai_failed" | "rules" | "capped";
  /** 1 without versions. */
  plans: number;
  /** Summed over plans. */
  proposals: { sent: number; valid: number; dropped: number };
  snapshot: { events: number; tasks: number };
};

export type AskDeps = GuessDeps & {
  profiles: ProfileRepository;
  basics: Pick<BasicsRepository, "log">;
  /** Null when the server has no AI set up. */
  model: LanguageModel | null;
  chat: AskChatRepository;
  /** Everything the planners read, built once per question (`assistantContext`). */
  context: () => Promise<AssistantContext>;
};

const UNKNOWN: AssistantAnswer = {
  lines: ["I can't answer that yet. Try one of these:"],
  actions: [],
  misfits: [],
  picker: null,
};
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
const WEEK_MS = 7 * DAY_MS;
const cut = (s: string, max: number) => s.slice(0, max);

/** What the chat keeps of an answer, cut to `SavedAnswerSchema`'s limits so a save never fails on length. */
export function savedOf(answer: AskAnswer): SavedAnswer {
  return {
    ai: answer.intent === "ai",
    lines: answer.lines.slice(0, 200).map((l) => cut(l, 2000)),
    note: answer.note === null ? null : cut(answer.note, 300),
    asks: answer.asks,
    plans: Array.from({ length: Math.min(3, Math.max(1, answer.plans.length)) }, (_, n) => {
      const plan = planAt(answer, n);
      return {
        name: plan.name === null ? null : cut(plan.name, 40),
        cards: plan.actions.slice(0, 100).map((a) => ({
          label: cut(a.label, 300),
          detail: a.detail === undefined ? null : cut(a.detail, 500),
        })),
        misfits: plan.misfits
          .slice(0, 100)
          .map((m) => ({ title: cut(m.title, 300), why: cut(m.why, 500) })),
      };
    }),
  };
}
const codeOf = (error: unknown) => (error instanceof DomainError ? error.code : "unexpected");
const NO_PROPOSALS = { sent: 0, valid: 0, dropped: 0 };

/**
 * Answers a question about the user's time (spec "Who answers"). With AI on the server, the user's
 * switch on and today's calls under the cap, the AI gets the question, the conversation and the
 * snapshot, and Orbit checks every change it proposes. Otherwise, after a failed call, or for the
 * free-time picker, the rules answer. Logs how it was answered, never the text.
 */
export async function ask(
  actor: Actor | null,
  input: unknown,
  deps: AskDeps,
  now: Instant,
): Promise<{ answer: AskAnswer; log: AskLog; turnId: string | null }> {
  const { userId } = requireActor(actor);
  const parsed = AskInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid question");
  const { question, picker, turnId } = parsed.data;
  const ctx = await deps.context();
  const { zone } = ctx;
  const today = localDateAt(Date.parse(now), zone) as LocalDate;
  const nowMinute = minuteOfDay(now, today, zone);
  const weekday = new Date(Date.parse(today)).getUTCDay();
  const ai = picker || !deps.model ? "off" : await aiState(userId, today, deps);

  // Logged before the call, so a failed call counts toward the cap. Losing one row never costs
  // the user the answer.
  await deps.basics.log
    .add(userId, {
      kind: "ask",
      lifeAreaId: null,
      weekday,
      hour: Math.floor(nowMinute / 60),
      date: today,
      outcome: ai === "on" ? "ai" : "rules",
    })
    .catch((error: unknown) =>
      deps.warn("assistant.log_failed", {
        code: error instanceof DomainError ? error.code : "unexpected",
      }),
    );

  let note = ai === "capped" ? CAP_NOTE : null;
  let log: AskLog = {
    outcome: ai === "capped" ? "capped" : "rules",
    plans: 1,
    proposals: NO_PROPOSALS,
    snapshot: { events: 0, tasks: 0 },
  };
  if (ai === "on" && deps.model) {
    const { snapshot, refs } = buildSnapshot(ctx);
    const counts = { events: snapshot.events.length, tasks: snapshot.tasks.length };
    const since = canonicalInstant(Date.parse(now) - WEEK_MS);
    const turns = await deps.chat.list(userId, { limit: 10, since }).catch((error: unknown) => {
      deps.warn("assistant.chat_read_failed", { code: codeOf(error) });
      return [];
    });
    const history = aiHistory(turns, now);
    const raw = await deps.model.converse({ question, history, snapshot }).catch(() => null);
    const reply = AiReplySchema.safeParse(raw);
    if (reply.success) {
      const { message } = reply.data;
      const checked = plansOf(reply.data).map((plan) => ({
        name: plan.name,
        sent: plan.proposals.length,
        ...checkProposals(plan.proposals, refs, ctx, snapshot.window),
      }));
      const versions = checked.length > 1;
      const only = checked[0]!;
      const answer: AskAnswer = {
        lines: message.split(/\r?\n/).filter((line) => line.trim() !== ""),
        actions: versions ? [] : only.actions,
        misfits: versions ? [] : only.misfits,
        plans: versions
          ? checked.map((c) => ({ name: c.name!, actions: c.actions, misfits: c.misfits }))
          : [],
        picker: null,
        intent: "ai",
        note: null,
        asks: reply.data.asks && checked.every((c) => c.actions.length === 0),
      };
      return {
        answer,
        turnId: await save(userId, question, answer, turnId, now, deps),
        log: {
          outcome: "ai",
          plans: checked.length,
          proposals: {
            sent: sum(checked, (c) => c.sent),
            valid: sum(checked, (c) => c.actions.length),
            dropped: sum(checked, (c) => c.dropped),
          },
          snapshot: counts,
        },
      };
    }
    note = FALLBACK_NOTE;
    log = { outcome: "ai_failed", plans: 1, proposals: NO_PROPOSALS, snapshot: counts };
  }

  const request = picker
    ? pickerRequest(picker, ctx, today)
    : readQuestion(question, { today, nowMinute, zone });
  const answer = request === null ? UNKNOWN : await planFor(userId, request, ctx, deps);
  const result: AskAnswer = {
    ...answer,
    intent: request?.intent ?? null,
    note,
    asks: false,
    plans: [],
  };
  return { answer: result, log, turnId: await save(userId, question, result, turnId, now, deps) };
}

/** Saves the answer to the chat (the picker's again replaces its turn); null when that failed. */
async function save(
  userId: UserId,
  question: string,
  answer: AskAnswer,
  turnId: string | undefined,
  now: Instant,
  deps: AskDeps,
): Promise<string | null> {
  try {
    const saved = savedOf(answer);
    if (turnId) return (await deps.chat.update(userId, turnId, saved)) ? turnId : null;
    return await deps.chat.add(userId, { question, answer: saved, createdAt: now });
  } catch (error) {
    deps.warn("assistant.chat_save_failed", { code: codeOf(error) });
    return null;
  }
}

/** "on" when the user's switch is on and today's AI calls are under the cap. */
async function aiState(
  userId: UserId,
  today: LocalDate,
  deps: AskDeps,
): Promise<"on" | "off" | "capped"> {
  const profile = await deps.profiles.get(userId);
  if (!profile?.preferences.askOrbitAi) return "off";
  const rows = await deps.basics.log.listSince(userId, today);
  const calls = rows.filter((r) => r.kind === "ask" && r.outcome === "ai" && r.date === today);
  return calls.length < AI_DAILY_CAP ? "on" : "capped";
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
    FREE_TIME_CHIP,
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
