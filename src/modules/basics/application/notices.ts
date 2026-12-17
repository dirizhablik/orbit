import { z } from "zod";
import { minuteOfDay } from "@/modules/events/domain";
// Deliberate cross-module port imports: a log row checks the area's owner and uses the profile zone.
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  localDateAt,
  type LocalDate,
} from "@/modules/shared/domain";
import { SuggestionKindSchema, type BasicsRepository } from "./ports";

const DismissInput = z.object({ id: z.string().min(1).max(200), date: LocalDateSchema }).strict();
const LogInput = z
  .object({
    kind: SuggestionKindSchema.exclude(["ask"]),
    areaId: LifeAreaIdSchema.nullable(),
    at: InstantSchema,
    outcome: z.enum(["accepted", "dismissed"]),
  })
  .strict();

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid notice input");
  return parsed.data;
}

/** The notice ids dismissed on `date`: they stay gone for that day. */
export async function dismissedNotices(
  actor: Actor | null,
  date: LocalDate,
  deps: { basics: BasicsRepository },
): Promise<string[]> {
  const { userId } = requireActor(actor);
  return deps.basics.dismissals.list(userId, date);
}

export async function dismissNotice(
  actor: Actor | null,
  input: unknown,
  deps: { basics: BasicsRepository },
): Promise<void> {
  const { userId } = requireActor(actor);
  const { id, date } = parse(DismissInput, input);
  await deps.basics.dismissals.add(userId, id, date);
}

/**
 * One row per fix tapped or "Not now". Weekday, hour and date come from `at` in the profile zone.
 * The table's area foreign key doesn't check the owner, so this does.
 */
export async function logSuggestion(
  actor: Actor | null,
  input: unknown,
  deps: { basics: BasicsRepository; areas: LifeAreaRepository; profiles: ProfileRepository },
): Promise<void> {
  const { userId } = requireActor(actor);
  const { kind, areaId, at, outcome } = parse(LogInput, input);
  const [profile, areas] = await Promise.all([
    deps.profiles.get(userId),
    areaId ? deps.areas.list(userId) : [],
  ]);
  if (!profile) throw new DomainError("not_found", "Profile not found");
  if (areaId && !areas.some((a) => a.id === areaId)) {
    throw new DomainError("not_found", "Area not found");
  }
  const zone = profile.timeZone;
  const date = LocalDateSchema.parse(localDateAt(Date.parse(at), zone));
  await deps.basics.log.add(userId, {
    kind,
    lifeAreaId: areaId,
    weekday: new Date(Date.parse(date)).getUTCDay(),
    hour: Math.floor(minuteOfDay(at, date, zone) / 60),
    date,
    outcome,
  });
}
