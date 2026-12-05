import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { LifeArea } from "@/modules/life-areas/domain";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, type Instant } from "@/modules/shared/domain";
import type { UserProfile } from "../domain";
import type { AccountDeleter } from "./account-deleter";
import type { ProfileRepository } from "./profile-repository";
import { getProfile } from "./use-cases";

export interface AccountExport {
  exportedAt: Instant;
  profile: UserProfile;
  lifeAreas: LifeArea[];
}

export async function exportAccountData(
  actor: Actor | null,
  deps: { profiles: ProfileRepository; areas: LifeAreaRepository },
  now: Instant,
): Promise<AccountExport> {
  const { userId } = requireActor(actor);
  const profile = await getProfile(actor, deps);
  return { exportedAt: now, profile, lifeAreas: await deps.areas.list(userId) };
}

/** Always deletes the actor; the target never comes from input. */
export async function deleteAccount(
  actor: Actor | null,
  confirmation: unknown,
  deps: { deleter: AccountDeleter },
): Promise<void> {
  const { userId } = requireActor(actor);
  if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== "delete")
    throw new DomainError("validation_failed", "Type delete to confirm");
  await deps.deleter.deleteUser(userId);
}
