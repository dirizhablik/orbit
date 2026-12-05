import { afterEach, describe, expect, it } from "vitest";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import { TimeZoneIdSchema, type Instant, type UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  const admin = adminClient();
  await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
});

async function newUser() {
  const user = await createTestUser("repo");
  created.push(user.id);
  return { ...user, id: user.id as UserId };
}

describe("supabase adapters", () => {
  it("profile adapter round-trips an update", async () => {
    const user = await newUser();
    const profiles = new SupabaseProfileRepository(user.client);
    const before = await profiles.get(user.id);
    expect(before).toMatchObject({ timeZone: "UTC", onboardingStatus: "not_started" });

    const updated = await profiles.update(user.id, {
      timeZone: TimeZoneIdSchema.parse("America/New_York"),
      onboardingStatus: "in_progress",
      preferences: { timeFormat: "24h" },
    });

    expect(updated).toMatchObject({
      timeZone: "America/New_York",
      onboardingStatus: "in_progress",
      preferences: { weekStartsOn: "monday", timeFormat: "24h" },
    });
    expect(await profiles.get(user.id)).toEqual(updated);
    // Proves the set_updated_at trigger fires on update.
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(before!.updatedAt));
  });

  it("insertMany twice keeps 7 areas", async () => {
    const user = await newUser();
    const areas = new SupabaseLifeAreaRepository(user.client);
    const now = new Date().toISOString() as Instant;
    await Promise.all([
      areas.insertMany(user.id, DEFAULT_LIFE_AREAS, now),
      areas.insertMany(user.id, DEFAULT_LIFE_AREAS, now),
    ]);
    const list = await areas.list(user.id);
    expect(list).toHaveLength(7);
    expect(list.map((a) => a.name)).toEqual(DEFAULT_LIFE_AREAS.map((a) => a.name));
  });
});
