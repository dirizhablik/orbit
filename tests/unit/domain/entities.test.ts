import { describe, expect, it } from "vitest";
import { UserProfileSchema } from "@/modules/profile/domain";
import { ALICE } from "../fixtures";

const owned = {
  ownerId: ALICE,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("user profile", () => {
  it("applies preference defaults and canonicalizes the zone", () => {
    const profile = UserProfileSchema.parse({
      id: ALICE,
      displayName: "Alex",
      timeZone: "europe/london",
      preferences: {},
      onboardingStatus: "not_started",
      createdAt: owned.createdAt,
      updatedAt: owned.updatedAt,
    });
    expect(profile.timeZone).toBe("Europe/London");
    expect(profile.preferences).toEqual({
      weekStartsOn: "monday",
      timeFormat: "12h",
      askOrbitAi: false,
    });
  });
});
