import { z } from "zod";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
// Deliberate cross-module port import: first run seeds areas alongside the profile.
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, TimeZoneIdSchema, type Instant } from "@/modules/shared/domain";
import { WeekStartSchema, type UserProfile } from "../domain";
import type { ProfileRepository } from "./profile-repository";

export const ProfileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100).optional(),
    timeZone: TimeZoneIdSchema.optional(),
    weekStartsOn: WeekStartSchema.optional(),
    timeFormat: z.enum(["12h", "24h"]).optional(),
    askOrbitAi: z.boolean().optional(),
  })
  .strict();

export async function getProfile(
  actor: Actor | null,
  deps: { profiles: ProfileRepository },
): Promise<UserProfile> {
  const { userId } = requireActor(actor);
  const profile = await deps.profiles.get(userId);
  if (profile === null) throw new DomainError("not_found", "Profile not found");
  return profile;
}

export async function updateProfile(
  actor: Actor | null,
  input: unknown,
  deps: { profiles: ProfileRepository },
): Promise<UserProfile> {
  const { userId } = requireActor(actor);
  const parsed = ProfileUpdateSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid profile update");
  // An empty patch reads instead of sending a no-column UPDATE.
  if (Object.values(parsed.data).every((v) => v === undefined)) return getProfile(actor, deps);
  const { displayName, timeZone, weekStartsOn, timeFormat, askOrbitAi } = parsed.data;
  return deps.profiles.update(userId, {
    ...(displayName !== undefined && { displayName }),
    ...(timeZone !== undefined && { timeZone }),
    ...((weekStartsOn !== undefined || timeFormat !== undefined || askOrbitAi !== undefined) && {
      preferences: {
        ...(weekStartsOn !== undefined && { weekStartsOn }),
        ...(timeFormat !== undefined && { timeFormat }),
        ...(askOrbitAi !== undefined && { askOrbitAi }),
      },
    }),
  });
}

/** One-time setup: adopt the browser time zone, seed default areas, move onboarding forward. */
export async function completeFirstRun(
  actor: Actor | null,
  browserTimeZone: unknown,
  deps: { profiles: ProfileRepository; areas: LifeAreaRepository },
  now: Instant,
): Promise<UserProfile> {
  const profile = await getProfile(actor, deps);
  if (profile.onboardingStatus !== "not_started") return profile;

  const zone = TimeZoneIdSchema.safeParse(browserTimeZone);
  if ((await deps.areas.list(profile.id)).length === 0) {
    await deps.areas.insertMany(profile.id, DEFAULT_LIFE_AREAS, now);
  }
  return deps.profiles.update(profile.id, {
    onboardingStatus: "in_progress",
    ...(zone.success && { timeZone: zone.data }),
  });
}
