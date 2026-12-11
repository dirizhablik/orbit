import { describe, expect, it, vi } from "vitest";
import {
  completeFirstRun,
  getProfile,
  updateProfile,
} from "@/modules/profile/application/use-cases";
import type { Actor } from "@/modules/shared/application";
import { FakeLifeAreaRepository, FakeProfileRepository, NOW, USER_ID } from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };

function setup() {
  return { profiles: new FakeProfileRepository(), areas: new FakeLifeAreaRepository() };
}

describe("profile use cases", () => {
  it("getProfile requires a signed-in actor", async () => {
    await expect(getProfile(null, setup())).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("getProfile throws not_found when the profile is missing", async () => {
    const deps = { profiles: new FakeProfileRepository(null) };
    await expect(getProfile(actor, deps)).rejects.toMatchObject({ code: "not_found" });
  });

  it("updateProfile rejects unknown fields", async () => {
    await expect(updateProfile(actor, { isAdmin: true }, setup())).rejects.toMatchObject({
      code: "validation_failed",
    });
  });

  it("updateProfile rejects a fixed-offset time zone", async () => {
    await expect(updateProfile(actor, { timeZone: "+05:00" }, setup())).rejects.toMatchObject({
      code: "validation_failed",
    });
  });

  it("updateProfile with an empty patch reads without updating", async () => {
    const deps = setup();
    const update = vi.spyOn(deps.profiles, "update");
    const profile = await updateProfile(actor, {}, deps);
    expect(profile.id).toBe(USER_ID);
    expect(update).not.toHaveBeenCalled();
  });

  it("updateProfile applies name and preferences", async () => {
    const updated = await updateProfile(
      actor,
      { displayName: "  Alex ", timeFormat: "24h" },
      setup(),
    );
    expect(updated.displayName).toBe("Alex");
    expect(updated.preferences).toEqual({
      weekStartsOn: "monday",
      timeFormat: "24h",
      askOrbitAi: false,
    });
  });

  it("updateProfile turns Ask Orbit's AI on and off", async () => {
    const deps = setup();
    expect((await updateProfile(actor, { askOrbitAi: true }, deps)).preferences.askOrbitAi).toBe(
      true,
    );
    expect((await updateProfile(actor, { askOrbitAi: false }, deps)).preferences.askOrbitAi).toBe(
      false,
    );
  });

  it("updateProfile rejects a non-boolean AI switch", async () => {
    await expect(updateProfile(actor, { askOrbitAi: "on" }, setup())).rejects.toMatchObject({
      code: "validation_failed",
    });
  });

  it("completeFirstRun sets the browser time zone and seeds 7 areas", async () => {
    const deps = setup();
    const profile = await completeFirstRun(actor, "America/New_York", deps, NOW);
    expect(profile.timeZone).toBe("America/New_York");
    expect(profile.onboardingStatus).toBe("in_progress");
    expect(await deps.areas.list(USER_ID)).toHaveLength(7);
  });

  it("completeFirstRun keeps UTC for an invalid zone", async () => {
    const profile = await completeFirstRun(actor, "Mars/Base", setup(), NOW);
    expect(profile.timeZone).toBe("UTC");
    expect(profile.onboardingStatus).toBe("in_progress");
  });

  it("completeFirstRun twice seeds once", async () => {
    const deps = setup();
    const first = await completeFirstRun(actor, "America/New_York", deps, NOW);
    const second = await completeFirstRun(actor, "Europe/Paris", deps, NOW);
    expect(second).toEqual(first);
    expect(await deps.areas.list(USER_ID)).toHaveLength(7);
  });

  it("completeFirstRun does not seed when the user already has areas", async () => {
    const deps = setup();
    await deps.areas.insertMany(
      USER_ID,
      [{ kind: "academics", name: "Mine", color: "#000000", weight: 5 }],
      NOW,
    );
    await completeFirstRun(actor, "UTC", deps, NOW);
    expect(await deps.areas.list(USER_ID)).toHaveLength(1);
  });
});
