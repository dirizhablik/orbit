import { z } from "zod";
import { logSuggestion, type BasicsRepository } from "@/modules/basics/application";
import { createHabit, type HabitRepository } from "@/modules/habits/application";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, LifeAreaIdSchema, TitleSchema, type Instant } from "@/modules/shared/domain";
import type { HiddenSuggestionRepository } from "./ports";

const AnswerInput = z
  .object({
    key: z.string().min(1).max(300),
    accept: z.boolean(),
    areaId: LifeAreaIdSchema,
    title: TitleSchema,
    perWeek: z.number().int().min(1).max(14),
  })
  .strict()
  .refine((i) => i.key.startsWith(`track:${i.areaId}:`)); // a key names a suggestion of this area

/**
 * "Track it" creates the habit (counted from events whose title has the suggestion's title);
 * either answer hides the suggestion for good and logs `habit_track` with no title. A failed log
 * write only warns: the answer stands, so a retry can't add the habit twice.
 */
export async function answerTrack(
  actor: Actor | null,
  input: unknown,
  deps: {
    habits: HabitRepository;
    hidden: HiddenSuggestionRepository;
    basics: BasicsRepository;
    areas: LifeAreaRepository;
    profiles: ProfileRepository;
    warn: (event: string, fields: { code: string }) => void;
  },
  now: Instant,
): Promise<void> {
  const { userId } = requireActor(actor);
  const parsed = AnswerInput.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid answer");
  const { key, accept, areaId, title, perWeek } = parsed.data;
  if (accept) {
    const cadence = { kind: "per_week", times: perWeek };
    await createHabit(
      actor,
      { lifeAreaId: areaId, title, cadence, counting: "events", keyword: title },
      deps,
      now,
    );
  } else {
    // "Not now" writes no habit, so the owner and archived check is here.
    const area = (await deps.areas.list(userId)).find((a) => a.id === areaId);
    if (!area || area.archivedAt !== null) throw new DomainError("not_found", "Area not found");
  }
  await deps.hidden.add(userId, key);
  try {
    await logSuggestion(
      actor,
      { kind: "habit_track", areaId, at: now, outcome: accept ? "accepted" : "dismissed" },
      deps,
    );
  } catch (error) {
    deps.warn("habits.track_log_failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
  }
}
