import { getBasicsContext, type BasicsDeps } from "@/modules/basics/application";
import { basicsBusy, offRanges } from "@/modules/basics/domain";
import { addDays } from "@/modules/events/domain";
import type { HabitRepository } from "@/modules/habits/application/ports";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import { calendarDays } from "@/modules/integrations/application/views";
import type {
  ChecklistRepository,
  PeopleRepository,
} from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  localDateAt,
  localMidnightInstant,
  type Instant,
  type LocalDate,
} from "@/modules/shared/domain";
import { busyRanges } from "@/modules/tasks/application/schedule";
import type { TaskRepository } from "@/modules/tasks/application/task-repository";
import { historyWeeks, spansOf, type History } from "../domain";
import type { HiddenSuggestionRepository } from "./ports";

export type HistoryDeps = Pick<IntegrationDeps, "areas" | "sources" | "items" | "events"> &
  BasicsDeps & {
    profiles: ProfileRepository;
    habits: HabitRepository;
    people: PeopleRepository;
    checklist: ChecklistRepository;
    tasks: TaskRepository;
    hidden: HiddenSuggestionRepository;
  };

const WEEK_MS = 7 * 86_400_000;

/** One read of everything Areas, Slipping and Me summarize: the history window plus 14 days ahead. */
export async function loadHistory(
  actor: Actor | null,
  now: Instant,
  deps: HistoryDeps,
): Promise<History> {
  const { userId } = requireActor(actor);
  const profile = await getProfile(actor, deps);
  const zone = profile.timeZone;
  const { weekStartsOn } = profile.preferences;
  const nowMs = Date.parse(now);
  const today = localDateAt(nowMs, zone) as LocalDate;
  const weeks = historyWeeks(today, weekStartsOn);
  const from = weeks[0]!.start;
  const [
    { days, areas },
    ctx,
    sleepOverrides,
    habits,
    checkoffs,
    people,
    checklist,
    completed,
    open,
    log,
    hidden,
  ] = await Promise.all([
    calendarDays(userId, { from, to: addDays(today, 15) }, now, zone, deps),
    // From this week's start: its overrides feed the meals pattern; the next 8 days', `busy`.
    getBasicsContext(actor, { from: weeks.at(-1)!.start, to: addDays(today, 8) }, deps),
    // The last 4 weeks' nights place as they were (the Me "late" pattern); one day back for the first morning.
    deps.basics.sleep.list(userId, { from: addDays(today, -28), to: today }),
    deps.habits.list(userId),
    deps.habits.checkoffs(userId, { from, to: today }),
    deps.people.list(userId),
    deps.checklist.list(userId),
    deps.tasks.listCompletedSince(userId, localMidnightInstant(from, zone)),
    deps.tasks.listOpen(userId),
    deps.basics.log.listSince(userId, from),
    deps.hidden.list(userId),
  ]);

  const spans = spansOf(days, zone);
  const ahead = days.filter((d) => d.date >= today);
  return {
    zone,
    weekStartsOn,
    now,
    today,
    weeks,
    past: spans
      .filter((s) => Date.parse(s.start) < nowMs)
      .map((s) => (Date.parse(s.end) > nowMs ? { ...s, end: now } : s)),
    upcoming: spans.filter((s) => {
      const start = Date.parse(s.start);
      return start >= nowMs && start < nowMs + WEEK_MS;
    }),
    days,
    areas,
    habits,
    checkoffs,
    people,
    checklist,
    completed,
    open,
    routine: ctx.routine,
    overrides: ctx.overrides,
    sleepOverrides,
    // Ask Orbit's rows ("ai", "rules") answer no suggestion.
    log: log.flatMap(({ kind, weekday, outcome }) =>
      outcome === "ai" || outcome === "rules" ? [] : [{ kind, weekday, outcome }],
    ),
    hidden: new Set(hidden),
    // As the Inbox builds them; meals and walks only where the overrides were read.
    busy: [
      ...busyRanges(ahead),
      ...basicsBusy(
        ahead.filter((d) => d.date < addDays(today, 8)),
        ctx,
        zone,
        now,
      ),
    ],
    off: offRanges(ctx.routine),
  };
}
