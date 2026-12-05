import { afterEach, describe, expect, it } from "vitest";
import { adminClient, anonClient, createTestUser } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const created: string[] = [];
async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  created.push(user.id);
  return user;
}

afterEach(async () => {
  const admin = adminClient();
  // Ignore "user not found": the deletion test removes its own user.
  await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
});

function area(owner_id: string, name = "School") {
  return { owner_id, name, kind: "academics", color: "#4f46e5", weight: 5, sort_order: 0 };
}

describe("row level security", () => {
  it("a new user gets a profile", async () => {
    const a = await newUser("a");
    const { data, error } = await a.client.from("profiles").select("*");
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data?.[0]).toMatchObject({
      id: a.id,
      time_zone: "UTC",
      onboarding_status: "not_started",
    });
  });

  it("users cannot read each other's rows", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const insert = await b.client.from("life_areas").insert(area(b.id));
    expect(insert.error).toBeNull();

    const areas = await a.client.from("life_areas").select("*");
    expect(areas.data).toEqual([]);
    const profiles = await a.client.from("profiles").select("id");
    expect(profiles.data).toEqual([{ id: a.id }]);
  });

  it("users cannot write each other's rows", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { data: row } = await b.client.from("life_areas").insert(area(b.id)).select().single();
    const id = row?.id ?? "";

    const upd = await a.client.from("life_areas").update({ name: "x" }).eq("id", id).select();
    expect(upd.error).toBeNull();
    expect(upd.data).toEqual([]);
    const del = await a.client.from("life_areas").delete().eq("id", id).select();
    expect(del.error).toBeNull();
    expect(del.data).toEqual([]);

    const check = await adminClient().from("life_areas").select("name, owner_id").eq("id", id);
    expect(check.data).toEqual([{ name: "School", owner_id: b.id }]);
  });

  it("a row cannot be moved to another user", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { data: row } = await a.client.from("life_areas").insert(area(a.id)).select().single();
    const id = row?.id ?? "";

    const move = await a.client.from("life_areas").update({ owner_id: b.id }).eq("id", id);
    expect(move.error?.code).toBe("42501");

    const check = await adminClient().from("life_areas").select("owner_id").eq("id", id);
    expect(check.data).toEqual([{ owner_id: a.id }]);
  });

  it("inserting for another user is rejected", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const { error } = await a.client.from("life_areas").insert(area(b.id));
    expect(error?.code).toBe("42501");
  });

  it("anonymous clients see nothing", async () => {
    await newUser("a");
    const anon = anonClient();
    const profiles = await anon.from("profiles").select("*");
    const areas = await anon.from("life_areas").select("*");
    expect(profiles.data).toEqual([]);
    expect(areas.data).toEqual([]);
  });

  it("duplicate active area names are rejected", async () => {
    const a = await newUser("a");
    const first = await a.client.from("life_areas").insert(area(a.id, "School"));
    expect(first.error).toBeNull();
    const second = await a.client.from("life_areas").insert(area(a.id, "school"));
    expect(second.error?.code).toBe("23505");
  });

  it("deleting the auth user deletes everything", async () => {
    const a = await newUser("a");
    await a.client.from("life_areas").insert(area(a.id));

    const admin = adminClient();
    const del = await admin.auth.admin.deleteUser(a.id);
    expect(del.error).toBeNull();

    const profiles = await admin.from("profiles").select("id").eq("id", a.id);
    const areas = await admin.from("life_areas").select("id").eq("owner_id", a.id);
    expect(profiles.data).toEqual([]);
    expect(areas.data).toEqual([]);
  });
});
