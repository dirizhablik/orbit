import { afterEach, describe, expect, it } from "vitest";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import {
  archiveLifeArea,
  createLifeArea,
  updateLifeArea,
} from "@/modules/life-areas/application/use-cases";
import { AREA_PALETTE } from "@/modules/life-areas/domain";
import type { Instant, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});
async function newUser() {
  const user = await createTestUser("area-repo");
  created.push(user.id);
  return user;
}
const now = () => new Date().toISOString() as Instant;

describe("manage areas under RLS", () => {
  it("insert, update and archive round-trip", async () => {
    const user = await newUser();
    const areas = new SupabaseLifeAreaRepository(user.client);
    const actor = { kind: "user" as const, userId: user.id as UserId };
    const made = await createLifeArea(
      actor,
      { name: "Garden", color: AREA_PALETTE[1] },
      { areas },
      now(),
    );
    expect(made).toMatchObject({ kind: "custom", weight: 5, sortOrder: 0 });
    await updateLifeArea(actor, { id: made.id, name: " Yard ", color: AREA_PALETTE[4] }, { areas });
    expect(await areas.list(user.id as UserId)).toMatchObject([
      { name: "Yard", color: AREA_PALETTE[4] },
    ]);
    await updateLifeArea(actor, { id: made.id, counts: false }, { areas });
    expect(await areas.list(user.id as UserId)).toMatchObject([{ counts: false }]);
    await archiveLifeArea(actor, { id: made.id }, { areas }, now());
    const [listed] = await areas.list(user.id as UserId);
    expect(listed).toMatchObject({ id: made.id });
    expect(listed!.archivedAt).not.toBeNull();
  });

  it("another user cannot update or archive my area", async () => {
    const [alice, bob] = [await newUser(), await newUser()];
    const aliceAreas = new SupabaseLifeAreaRepository(alice.client);
    const made = await aliceAreas.insert(
      alice.id as UserId,
      { name: "Mine", color: AREA_PALETTE[0]!, kind: "custom", weight: 5, sortOrder: 0 },
      now(),
    );
    const bobAreas = new SupabaseLifeAreaRepository(bob.client);
    await bobAreas.update(alice.id as UserId, made.id, { name: "Stolen", counts: false });
    await bobAreas.archive(alice.id as UserId, made.id, now());
    expect(await aliceAreas.list(alice.id as UserId)).toMatchObject([
      { name: "Mine", counts: true, archivedAt: null },
    ]);
  });
});
