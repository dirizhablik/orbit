import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError } from "@/modules/shared/domain";
import { DEFAULT_ROUTINE, RoutineSchema, type Routine } from "../domain";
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
