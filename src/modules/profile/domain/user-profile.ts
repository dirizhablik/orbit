import { z } from "zod";
import { InstantSchema, TimeZoneIdSchema, UserIdSchema } from "@/modules/shared/domain";

export const OnboardingStatusSchema = z.enum(["not_started", "in_progress", "completed"]);
export type OnboardingStatus = z.infer<typeof OnboardingStatusSchema>;

export const WeekStartSchema = z.enum(["monday", "sunday"]);

export const UserPreferencesSchema = z.object({
  weekStartsOn: WeekStartSchema.default("monday"),
  timeFormat: z.enum(["12h", "24h"]).default("12h"),
  /** The user's switch for Ask Orbit's AI; it only counts when AI is configured on the server. */
  askOrbitAi: z.boolean().default(false),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

/**
 * Application profile for an authenticated identity. `id` equals the auth
 * provider's user id (Supabase `auth.users.id`); identity itself (email,
 * credentials) is owned by the auth provider and is not duplicated here.
 */
export const UserProfileSchema = z.object({
  id: UserIdSchema,
  displayName: z.string().trim().min(1).max(100),
  timeZone: TimeZoneIdSchema,
  preferences: UserPreferencesSchema,
  onboardingStatus: OnboardingStatusSchema,
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type UserProfile = z.infer<typeof UserProfileSchema>;
