import { z } from "zod";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  HabitIdSchema,
  LifeAreaIdSchema,
  LocalDateSchema,
  localDateAt,
  TitleSchema,
  type Instant,
  type UserId,
} from "@/modules/shared/domain";
import { HabitCadenceSchema, HabitCountingSchema, HabitKeywordSchema, type Habit } from "../domain";
import type { HabitRepository } from "./ports";

type Deps = { habits: HabitRepository };

const Id = z.object({ id: HabitIdSchema });
const CreateInput = z.object({
  lifeAreaId: LifeAreaIdSchema,
  title: TitleSchema,
  cadence: HabitCadenceSchema,
  counting: HabitCountingSchema,
  keyword: HabitKeywordSchema.default(null),
});
const UpdateInput = Id.extend({
  title: TitleSchema.optional(),
  cadence: HabitCadenceSchema.optional(),
  counting: HabitCountingSchema.optional(),
  keyword: HabitKeywordSchema.optional(),
  active: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid habit");
  return parsed.data;
}

/** Someone else's habit looks like a missing one. */
async function requireHabit(userId: UserId, id: Habit["id"], deps: Deps): Promise<Habit> {
  const habit = await deps.habits.get(userId, id);
  if (habit === null) throw new DomainError("not_found", "Habit not found");
  return habit;
}

export async function createHabit(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { areas: LifeAreaRepository },
  now: Instant,
): Promise<Habit> {
  const { userId } = requireActor(actor);
  const fields = parse(CreateInput, input);
  const area = (await deps.areas.list(userId)).find((a) => a.id === fields.lifeAreaId);
  if (!area || area.archivedAt !== null) throw new DomainError("not_found", "Area not found");
  return deps.habits.insert(userId, { ...fields, active: true }, now);
}

export async function updateHabit(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  const { id, ...fields } = parse(UpdateInput, input);
  await requireHabit(userId, id, deps);
  await deps.habits.update(userId, id, fields);
}

export async function deleteHabit(actor: Actor | null, input: unknown, deps: Deps): Promise<void> {
  const { userId } = requireActor(actor);
  const { id } = parse(Id, input);
  await requireHabit(userId, id, deps);
  await deps.habits.remove(userId, id);
}

/** Checks today off, or unchecks it. Today is the date in the profile's zone. */
export async function toggleCheckoff(
  actor: Actor | null,
  input: unknown,
  now: number,
  deps: Deps & { profiles: ProfileRepository },
): Promise<{ checked: boolean }> {
  const { userId } = requireActor(actor);
  const { habitId } = parse(z.object({ habitId: HabitIdSchema }), input);
  const habit = await requireHabit(userId, habitId, deps);
  // Events-only habits count from the calendar; a check-off would be ignored.
  if (habit.counting === "events") {
    throw new DomainError("validation_failed", "This habit counts from events");
  }
  const { timeZone } = await getProfile(actor, deps);
  const today = LocalDateSchema.parse(localDateAt(now, timeZone));
  const done = (await deps.habits.checkoffs(userId, { from: today, to: today })).some(
    (c) => c.habitId === habitId,
  );
  if (done) await deps.habits.removeCheckoff(userId, habitId, today);
  else await deps.habits.addCheckoff(userId, habitId, today);
  return { checked: !done };
}
