import { LifeAreaSchema, type LifeArea } from "@/modules/life-areas/domain";
import { UserProfileSchema, type UserProfile } from "@/modules/profile/domain";
import { DomainError } from "@/modules/shared/domain";
import type { Database } from "./database.types";

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
type LifeAreaRow = Database["public"]["Tables"]["life_areas"]["Row"];

/** Postgres returns `+00:00`; the domain wants `Z`. */
const instant = (value: string): string => new Date(value).toISOString();

/** Row content never goes into the error: a bad row reports only its table. */
function parseRow<T>(table: string, result: { success: boolean; data?: T }): T {
  if (!result.success || result.data === undefined) {
    throw new DomainError("storage_failed", `Invalid ${table} row`);
  }
  return result.data;
}

export function profileFromRow(row: ProfileRow): UserProfile {
  return parseRow(
    "profiles",
    UserProfileSchema.safeParse({
      id: row.id,
      displayName: row.display_name,
      timeZone: row.time_zone,
      preferences: { weekStartsOn: row.week_starts_on, timeFormat: row.time_format },
      onboardingStatus: row.onboarding_status,
      createdAt: instant(row.created_at),
      updatedAt: instant(row.updated_at),
    }),
  );
}

export function lifeAreaFromRow(row: LifeAreaRow): LifeArea {
  return parseRow(
    "life_areas",
    LifeAreaSchema.safeParse({
      id: row.id,
      ownerId: row.owner_id,
      name: row.name,
      kind: row.kind,
      color: row.color,
      description: row.description,
      weight: row.weight,
      sortOrder: row.sort_order,
      archivedAt: row.archived_at === null ? null : instant(row.archived_at),
      createdAt: instant(row.created_at),
      updatedAt: instant(row.updated_at),
    }),
  );
}
