import { requireActor, type Actor } from "@/modules/shared/application";
import type { LifeArea } from "../domain";
import type { LifeAreaRepository } from "./life-area-repository";

export async function listLifeAreas(
  actor: Actor | null,
  deps: { areas: LifeAreaRepository },
): Promise<LifeArea[]> {
  const { userId } = requireActor(actor);
  const areas = await deps.areas.list(userId);
  return [...areas].sort((a, b) => a.sortOrder - b.sortOrder);
}
