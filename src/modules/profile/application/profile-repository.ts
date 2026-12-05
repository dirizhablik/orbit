import type { UserId } from "@/modules/shared/domain";
import type { UserPreferences, UserProfile } from "../domain";

export type ProfilePatch = Partial<
  Pick<UserProfile, "displayName" | "timeZone" | "onboardingStatus">
> & { preferences?: Partial<UserPreferences> };

export interface ProfileRepository {
  get(userId: UserId): Promise<UserProfile | null>;
  update(userId: UserId, patch: ProfilePatch): Promise<UserProfile>;
}
