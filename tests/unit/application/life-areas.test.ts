import { describe, expect, it } from "vitest";
import { AREA_PALETTE, DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import {
  archiveLifeArea,
  createLifeArea,
  listLifeAreas,
  updateLifeArea,
} from "@/modules/life-areas/application/use-cases";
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

describe("managing areas", () => {
  const other: Actor = { kind: "user", userId: "00000000-0000-4000-8000-0000000000ff" as never };
  async function seeded() {
    const areas = new FakeLifeAreaRepository();
    await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    return areas;
  }

  it("creates a custom area with the next sort order and a palette color", async () => {
    const areas = await seeded();
    const made = await createLifeArea(
      actor,
      { name: "  Garden ", color: AREA_PALETTE[2] },
      { areas },
      NOW,
    );
    expect(made).toMatchObject({ name: "Garden", kind: "custom", weight: 5, sortOrder: 7 });
    expect(made.color).toBe(AREA_PALETTE[2]);
  });

  it("rejects a color outside the palette and a blank name", async () => {
    const areas = await seeded();
    await expect(
      createLifeArea(actor, { name: "X", color: "#123456" }, { areas }, NOW),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await expect(
      createLifeArea(actor, { name: "  ", color: AREA_PALETTE[0] }, { areas }, NOW),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("rejects a non-boolean counts", async () => {
    const areas = await seeded();
    const id = areas.rows[0]!.id;
    await expect(updateLifeArea(actor, { id, counts: "no" }, { areas })).rejects.toMatchObject({
      code: "validation_failed",
    });
  });

  it("renames (trimmed) and recolors", async () => {
    const areas = await seeded();
    const id = areas.rows[0]!.id;
    await updateLifeArea(actor, { id, name: " Study ", color: AREA_PALETTE[3] }, { areas });
    expect(areas.rows[0]).toMatchObject({ name: "Study", color: AREA_PALETTE[3] });
  });

  it("archives: the area stays listed with archivedAt set; archiving again is a no-op", async () => {
    const areas = await seeded();
    const id = areas.rows[0]!.id;
    await archiveLifeArea(actor, { id }, { areas }, NOW);
    const later = "2026-12-11T00:00:00.000Z" as typeof NOW;
    await archiveLifeArea(actor, { id }, { areas }, later);
    const list = await listLifeAreas(actor, { areas });
    expect(list.find((a) => a.id === id)?.archivedAt).toBe(NOW);
  });

  it("treats another user's area id as not found", async () => {
    const areas = await seeded();
    const id = areas.rows[0]!.id;
    await expect(updateLifeArea(other, { id, name: "Mine" }, { areas })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(archiveLifeArea(other, { id }, { areas }, NOW)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
