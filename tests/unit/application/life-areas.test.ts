import { describe, expect, it } from "vitest";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import { listLifeAreas } from "@/modules/life-areas/application/use-cases";
import type { Actor } from "@/modules/shared/application";
import { FakeLifeAreaRepository, NOW, USER_ID } from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };

describe("listLifeAreas", () => {
  it("requires a signed-in actor", async () => {
    await expect(
      listLifeAreas(null, { areas: new FakeLifeAreaRepository() }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("returns areas sorted by sortOrder", async () => {
    const areas = new FakeLifeAreaRepository();
    await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    areas.rows.reverse();
    const list = await listLifeAreas(actor, { areas });
    expect(list.map((a) => a.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
