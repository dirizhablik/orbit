import { describe, expect, it } from "vitest";
import {
  addChecklistItem,
  clearDone,
  removeChecklistItem,
  reorderChecklist,
  updateChecklistItem,
} from "@/modules/life-areas/application/checklist";
import { addPerson, removePerson, updatePerson } from "@/modules/life-areas/application/people";
import { DEFAULT_LIFE_AREAS, type LifeArea } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import type { ChecklistItemId, UserId } from "@/modules/shared/domain";
import {
  FakeChecklistRepository,
  FakeLifeAreaRepository,
  FakePeopleRepository,
  FakeProfileRepository,
  newProfile,
  NOW,
  USER_ID,
} from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "00000000-0000-4000-8000-0000000000ff" as UserId;
const other: Actor = { kind: "user", userId: OTHER };

async function setup() {
  const areas = new FakeLifeAreaRepository();
  await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
  await areas.insertMany(OTHER, DEFAULT_LIFE_AREAS, NOW);
  const deps = {
    areas,
    people: new FakePeopleRepository(),
    checklist: new FakeChecklistRepository(),
    profiles: new FakeProfileRepository(newProfile({ timeZone: "America/New_York" as never })),
  };
  const [area, area2] = (await areas.list(USER_ID)) as [LifeArea, LifeArea];
  return { deps, area, area2, theirs: (await areas.list(OTHER))[0]! };
}

describe("people", () => {
  it("needs a name and 1 to 90 days", async () => {
    const { deps, area } = await setup();
    const add = (extra: object) => addPerson(actor, { lifeAreaId: area.id, ...extra }, deps, NOW);
    expect(await add({ name: " Mom ", everyDays: 7 })).toMatchObject({
      name: "Mom",
      everyDays: 7,
      lastSeenOn: null,
    });
    for (const bad of [
      { name: " ", everyDays: 7 },
      { name: "Mom", everyDays: 0 },
      { name: "Mom", everyDays: 91 },
    ]) {
      await expect(add(bad)).rejects.toMatchObject({ code: "validation_failed" });
    }
  });

  it("refuses an archived area and someone else's area as not_found", async () => {
    const { deps, area, theirs } = await setup();
    const input = { name: "Mom", everyDays: 7 };
    await expect(
      addPerson(actor, { ...input, lifeAreaId: theirs.id }, deps, NOW),
    ).rejects.toMatchObject({ code: "not_found" });
    await deps.areas.archive(USER_ID, area.id, NOW);
    await expect(
      addPerson(actor, { ...input, lifeAreaId: area.id }, deps, NOW),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses a lastSeenOn after today in the profile zone", async () => {
    const { deps, area } = await setup();
    const p = await addPerson(actor, { lifeAreaId: area.id, name: "Mom", everyDays: 7 }, deps, NOW);
    const at = Date.parse("2026-03-08T04:30:00Z"); // still Mar 7 in New York
    await updatePerson(actor, { id: p.id, lastSeenOn: "2026-03-07" }, deps, at);
    expect((await deps.people.list(USER_ID))[0]!.lastSeenOn).toBe("2026-03-07");
    await expect(
      updatePerson(actor, { id: p.id, lastSeenOn: "2026-03-08" }, deps, at),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await updatePerson(actor, { id: p.id, lastSeenOn: null, name: "Dad" }, deps, at);
    expect((await deps.people.list(USER_ID))[0]).toMatchObject({ lastSeenOn: null, name: "Dad" });
  });

  it("another user's person is not_found for update and remove", async () => {
    const { deps, area } = await setup();
    const p = await addPerson(actor, { lifeAreaId: area.id, name: "Mom", everyDays: 7 }, deps, NOW);
    await expect(updatePerson(other, { id: p.id, name: "X" }, deps, 0)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(removePerson(other, { id: p.id }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
    await removePerson(actor, { id: p.id }, deps);
    expect(await deps.people.list(USER_ID)).toEqual([]);
  });
});

describe("checklist", () => {
  async function items(deps: Awaited<ReturnType<typeof setup>>["deps"], area: LifeArea) {
    const add = (text: string) => addChecklistItem(actor, { lifeAreaId: area.id, text }, deps, NOW);
    return [await add("a"), await add("b"), await add("c")];
  }

  it("appends new items last and refuses over 500 chars", async () => {
    const { deps, area } = await setup();
    const made = await items(deps, area);
    expect(made.map((i) => i.sortOrder)).toEqual([0, 1, 2]);
    await expect(
      addChecklistItem(actor, { lifeAreaId: area.id, text: "x".repeat(501) }, deps, NOW),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await expect(
      addChecklistItem(actor, { lifeAreaId: area.id, text: "  " }, deps, NOW),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("refuses an archived or foreign area as not_found", async () => {
    const { deps, area, theirs } = await setup();
    await expect(
      addChecklistItem(actor, { lifeAreaId: theirs.id, text: "a" }, deps, NOW),
    ).rejects.toMatchObject({ code: "not_found" });
    await deps.areas.archive(USER_ID, area.id, NOW);
    await expect(
      addChecklistItem(actor, { lifeAreaId: area.id, text: "a" }, deps, NOW),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("updates, removes, and hides another user's items", async () => {
    const { deps, area } = await setup();
    const [a] = await items(deps, area);
    await updateChecklistItem(actor, { id: a!.id, text: " z ", done: true }, deps);
    expect((await deps.checklist.list(USER_ID))[0]).toMatchObject({ text: "z", done: true });
    await expect(
      updateChecklistItem(other, { id: a!.id, done: false }, deps),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(removeChecklistItem(other, { id: a!.id }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
    await removeChecklistItem(actor, { id: a!.id }, deps);
    expect(await deps.checklist.list(USER_ID)).toHaveLength(2);
  });

  it("clearDone removes only done items in that area", async () => {
    const { deps, area, area2 } = await setup();
    const [a, b] = await items(deps, area);
    const elsewhere = await addChecklistItem(
      actor,
      { lifeAreaId: area2.id, text: "other area" },
      deps,
      NOW,
    );
    for (const i of [a!, elsewhere])
      await updateChecklistItem(actor, { id: i.id, done: true }, deps);
    await clearDone(actor, { areaId: area.id }, deps);
    const left = (await deps.checklist.list(USER_ID)).map((i) => i.id);
    expect(left).toContain(b!.id);
    expect(left).toContain(elsewhere.id);
    expect(left).not.toContain(a!.id);
    await expect(clearDone(other, { areaId: area.id }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("reorders to exactly the area's items, and refuses a missing or foreign id", async () => {
    const { deps, area, area2 } = await setup();
    const [a, b, c] = await items(deps, area);
    const stray = await addChecklistItem(actor, { lifeAreaId: area2.id, text: "s" }, deps, NOW);
    await reorderChecklist(actor, { areaId: area.id, ids: [c!.id, a!.id, b!.id] }, deps);
    expect(
      (await deps.checklist.list(USER_ID))
        .filter((i) => i.lifeAreaId === area.id)
        .map((i) => i.text),
    ).toEqual(["c", "a", "b"]);
    const reorder = (ids: ChecklistItemId[]) =>
      reorderChecklist(actor, { areaId: area.id, ids }, deps);
    await expect(reorder([a!.id, b!.id])).rejects.toMatchObject({ code: "validation_failed" });
    await expect(reorder([a!.id, b!.id, stray.id])).rejects.toMatchObject({
      code: "validation_failed",
    });
    await expect(reorder([a!.id, a!.id, b!.id])).rejects.toMatchObject({
      code: "validation_failed",
    });
  });
});
