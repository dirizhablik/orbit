import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ProfilePatch,
  ProfileRepository,
} from "@/modules/profile/application/profile-repository";
import type { UserProfile } from "@/modules/profile/domain";
import { DomainError, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { profileFromRow } from "./mappers";

export class SupabaseProfileRepository implements ProfileRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async get(userId: UserId): Promise<UserProfile | null> {
    const { data, error } = await this.db
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw new DomainError("storage_failed", `Profile read failed: ${error.code}`);
    return data ? profileFromRow(data) : null;
  }

  async update(userId: UserId, patch: ProfilePatch): Promise<UserProfile> {
    const { preferences, ...rest } = patch;
    const { data, error } = await this.db
      .from("profiles")
      .update({
        display_name: rest.displayName,
        time_zone: rest.timeZone,
        onboarding_status: rest.onboardingStatus,
        week_starts_on: preferences?.weekStartsOn,
        time_format: preferences?.timeFormat,
        ai_enabled: preferences?.askOrbitAi,
      })
      .eq("id", userId)
      .select()
      .maybeSingle();
    if (error) throw new DomainError("storage_failed", `Profile update failed: ${error.code}`);
    if (!data) throw new DomainError("not_found", "Profile not found");
    return profileFromRow(data);
  }
}
