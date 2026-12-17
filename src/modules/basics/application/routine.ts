import { z } from "zod";
import { addDays } from "@/modules/events/domain";
// Deliberate cross-module port imports, as in notices.ts: a log row checks the owner and zone.
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  LocalDateSchema,
  localDateAt,
  type Instant,
  type UserId,
} from "@/modules/shared/domain";
import {
  DEFAULT_ROUTINE,
  RoutineSchema,
  suggestRoutine,
  type Routine,
  type RoutineSuggestion,
} from "../domain";
import { logSuggestion } from "./notices";
import type { BasicsRepository } from "./ports";

type Deps = { basics: BasicsRepository };

export async function getRoutine(actor: Actor | null, deps: Deps): Promise<Routine> {
  const { userId } = requireActor(actor);
  return (await deps.basics.routine.get(userId)) ?? DEFAULT_ROUTINE;
}

export async function saveRoutine(
  actor: Actor | null,
  input: unknown,
  deps: Deps,
): Promise<Routine> {
  const { userId } = requireActor(actor);
  const parsed = RoutineSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid routine");
  await deps.basics.routine.save(userId, parsed.data);
  return parsed.data;
}

/** The hidden-suggestions store, as far as routine suggestions use it (insights owns the port). */
type HiddenStore = {
  list(userId: UserId): Promise<string[]>;
  add(userId: UserId, key: string): Promise<void>;
};

/** "Orbit noticed": the meals the student keeps moving to about the same time. */
export async function routineSuggestions(
  actor: Actor | null,
  now: Instant,
  deps: { basics: BasicsRepository; profiles: ProfileRepository; hidden: HiddenStore },
): Promise<RoutineSuggestion[]> {
  const { userId } = requireActor(actor);
  const profile = await deps.profiles.get(userId);
  if (!profile) throw new DomainError("not_found", "Profile not found");
  const today = LocalDateSchema.parse(localDateAt(Date.parse(now), profile.timeZone));
  const [routine, overrides, hidden] = await Promise.all([
    deps.basics.routine.get(userId),
    // 14 days back is as far as suggestRoutine looks.
    deps.basics.overrides.list(userId, { from: addDays(today, -14), to: today }),
    deps.hidden.list(userId),
  ]);
  return suggestRoutine({
    routine: routine ?? DEFAULT_ROUTINE,
    overrides,
    hidden: new Set(hidden),
    today,
  });
}

const AnswerInput = z
  .object({
    meal: z.enum(["breakfast", "lunch", "dinner"]),
    minute: z.number().int().min(0).max(1439),
    accept: z.boolean(),
  })
  .strict();

/**
 * "Make it usual" saves that minute as the meal's usual time (through `saveRoutine`); either answer
 * hides the suggestion's id and logs `routine`, with no text. A failed log only warns.
 */
export async function answerRoutineSuggestion(
  actor: Actor | null,
  input: unknown,
  deps: {
    basics: BasicsRepository;
    hidden: HiddenStore;
    areas: LifeAreaRepository;
    profiles: ProfileRepository;
    warn: (event: string, fields: { code: string }) => void;
  },
  now: Instant,
): Promise<Routine | null> {
  const { userId } = requireActor(actor);
  const parsed = AnswerInput.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid answer");
  const { meal, minute, accept } = parsed.data;
  let saved: Routine | null = null;
  if (accept) {
    const current = await getRoutine(actor, deps);
    saved = await saveRoutine(
      actor,
      { ...current, meals: { ...current.meals, [meal]: minute } },
      deps,
    );
  }
  await deps.hidden.add(userId, `routine:${meal}:${minute}`);
  try {
    await logSuggestion(
      actor,
      { kind: "routine", areaId: null, at: now, outcome: accept ? "accepted" : "dismissed" },
      deps,
    );
  } catch (error) {
    deps.warn("routine.suggestion_log_failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
  }
  return saved;
}
