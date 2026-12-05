import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { LifeArea, LifeAreaTemplate } from "@/modules/life-areas/domain";
import type {
  ProfilePatch,
  ProfileRepository,
} from "@/modules/profile/application/profile-repository";
import { UserProfileSchema, type UserProfile } from "@/modules/profile/domain";
import { DomainError, type Instant, type UserId } from "@/modules/shared/domain";

export const USER_ID = "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b" as UserId;
export const NOW = "2026-12-04T10:00:00Z" as Instant;

export function newProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return UserProfileSchema.parse({
    id: USER_ID,
    displayName: "Sam",
    timeZone: "UTC",
    preferences: {},
    onboardingStatus: "not_started",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

export class FakeProfileRepository implements ProfileRepository {
  constructor(private profile: UserProfile | null = newProfile()) {}

  async get(userId: UserId): Promise<UserProfile | null> {
    return this.profile?.id === userId ? this.profile : null;
  }

  async update(userId: UserId, patch: ProfilePatch): Promise<UserProfile> {
    if (this.profile?.id !== userId) throw new DomainError("not_found", "Profile not found");
    const { preferences, ...rest } = patch;
    this.profile = {
      ...this.profile,
      ...rest,
      preferences: { ...this.profile.preferences, ...preferences },
    };
    return this.profile;
  }
}

export class FakeLifeAreaRepository implements LifeAreaRepository {
  rows: LifeArea[] = [];

  async list(ownerId: UserId): Promise<LifeArea[]> {
    return this.rows.filter((a) => a.ownerId === ownerId);
  }

  async insertMany(
    ownerId: UserId,
    areas: readonly LifeAreaTemplate[],
    now: Instant,
  ): Promise<void> {
    areas.forEach((area, index) => {
      const taken = this.rows.some(
        (r) => r.ownerId === ownerId && r.name.toLowerCase() === area.name.toLowerCase(),
      );
      if (taken) return;
      this.rows.push({
        ...area,
        id: crypto.randomUUID() as LifeArea["id"],
        ownerId,
        description: null,
        sortOrder: index,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
}
