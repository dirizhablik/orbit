import { describe, expect, it, vi } from "vitest";
import { deleteAccount, exportAccountData } from "@/modules/profile/application/account-use-cases";
import type { Actor } from "@/modules/shared/application";
import type { UserId } from "@/modules/shared/domain";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import { FakeLifeAreaRepository, FakeProfileRepository, NOW, USER_ID } from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "1c9d8e7f-6a5b-4c3d-8e2f-0a1b2c3d4e5f" as UserId;

describe("deleteAccount", () => {
  it("requires typing delete", async () => {
    const deleter = { deleteUser: vi.fn() };
    await expect(deleteAccount(actor, "yes", { deleter })).rejects.toMatchObject({
      code: "validation_failed",
    });
    expect(deleter.deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the actor, not an id from input", async () => {
    const deleter = { deleteUser: vi.fn() };
    await deleteAccount(actor, "  Delete ", { deleter });
    expect(deleter.deleteUser).toHaveBeenCalledExactlyOnceWith(USER_ID);
  });
});

describe("exportAccountData", () => {
  it("returns only the actor's data", async () => {
    const areas = new FakeLifeAreaRepository();
    await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    await areas.insertMany(OTHER, DEFAULT_LIFE_AREAS.slice(0, 2), NOW);
    const result = await exportAccountData(
      actor,
      { profiles: new FakeProfileRepository(), areas },
      NOW,
    );
    expect(result.exportedAt).toBe(NOW);
    expect(result.profile.id).toBe(USER_ID);
    expect(result.lifeAreas).toHaveLength(DEFAULT_LIFE_AREAS.length);
    expect(result.lifeAreas.every((a) => a.ownerId === USER_ID)).toBe(true);
  });
});
