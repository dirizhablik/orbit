import { z } from "zod";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  LifeAreaIdSchema,
  LocalDateSchema,
  localDateAt,
  PersonIdSchema,
  TitleSchema,
  type Instant,
  type UserId,
} from "@/modules/shared/domain";
import type { Person } from "../domain";
import type { LifeAreaRepository, PeopleRepository } from "./life-area-repository";

type Deps = { people: PeopleRepository };

const EveryDays = z.number().int().min(1).max(90);
const Id = z.object({ id: PersonIdSchema });
const CreateInput = z.object({
  lifeAreaId: LifeAreaIdSchema,
  name: TitleSchema,
  everyDays: EveryDays,
});
const UpdateInput = Id.extend({
  name: TitleSchema.optional(),
  everyDays: EveryDays.optional(),
  lastSeenOn: LocalDateSchema.nullable().optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid person");
  return parsed.data;
}

/** Someone else's person looks like a missing one. */
async function requirePerson(userId: UserId, id: Person["id"], deps: Deps) {
  const person = (await deps.people.list(userId)).find((p) => p.id === id);
  if (!person) throw new DomainError("not_found", "Person not found");
  return person;
}

export async function addPerson(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { areas: LifeAreaRepository },
  now: Instant,
): Promise<Person> {
  const { userId } = requireActor(actor);
  const fields = parse(CreateInput, input);
  const area = (await deps.areas.list(userId)).find((a) => a.id === fields.lifeAreaId);
  if (!area || area.archivedAt !== null) throw new DomainError("not_found", "Area not found");
  return deps.people.insert(userId, { ...fields, lastSeenOn: null }, now);
}

export async function updatePerson(
  actor: Actor | null,
  input: unknown,
  deps: Deps & { profiles: ProfileRepository },
  nowMs: number,
): Promise<void> {
  const { userId } = requireActor(actor);
  const { id, ...fields } = parse(UpdateInput, input);
  await requirePerson(userId, id, deps);
  if (fields.lastSeenOn) {
    const { timeZone } = await getProfile(actor, deps);
    // ISO dates compare as strings.
    if (fields.lastSeenOn > localDateAt(nowMs, timeZone)) {
      throw new DomainError("validation_failed", "Last seen cannot be in the future");
    }
  }
  await deps.people.update(userId, id, fields);
}

export async function removePerson(actor: Actor | null, input: unknown, deps: Deps) {
  const { userId } = requireActor(actor);
  const { id } = parse(Id, input);
  await requirePerson(userId, id, deps);
  await deps.people.remove(userId, id);
}
