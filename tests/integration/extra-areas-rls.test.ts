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
  await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
});

async function newArea(userId: string, name = "Area"): Promise<string> {
  const { data, error } = await adminClient()
    .from("life_areas")
    .insert({ owner_id: userId, name, kind: "custom", color: "#112233", weight: 5, sort_order: 0 })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id;
}

const timed = {
  start_at: "2026-12-28T15:00:00Z",
  end_at: "2026-12-28T16:00:00Z",
  time_zone: "UTC",
};
async function newEvent(u: TestUser, main: string | null): Promise<string> {
  const { data, error } = await u.client
    .from("events")
    .insert({ owner_id: u.id, title: "Gym", ...timed, life_area_id: main })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id;
}

const extrasOf = async (u: TestUser, eventId: string) =>
  (
    (await u.client.from("event_extra_areas").select("life_area_id").eq("event_id", eventId))
      .data ?? []
  )
    .map((r) => r.life_area_id)
    .sort();

describe("event_extra_areas", () => {
  it("a user can't read another user's extras", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const [main, extra] = [await newArea(a.id, "Main"), await newArea(a.id, "Extra")];
    const ev = await newEvent(a, main);
    const ins = await a.client
      .from("event_extra_areas")
      .insert({ owner_id: a.id, event_id: ev, life_area_id: extra });
    expect(ins.error).toBeNull();

    expect((await b.client.from("event_extra_areas").select("*")).data).toEqual([]);
    expect(await extrasOf(a, ev)).toEqual([extra]);
  });

  it("an extra can't point at another user's area or event", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const main = await newArea(a.id, "Main");
    const ev = await newEvent(a, main);
    const theirArea = await newArea(b.id, "Theirs");
    const theirEvent = await newEvent(b, await newArea(b.id, "Their main"));
    const mine = await newArea(a.id, "Mine");

    const area = await a.client
      .from("event_extra_areas")
      .insert({ owner_id: a.id, event_id: ev, life_area_id: theirArea });
    expect(area.error?.code).toBe("23503");
    const event = await a.client
      .from("event_extra_areas")
      .insert({ owner_id: a.id, event_id: theirEvent, life_area_id: mine });
    expect(event.error?.code).toBe("23503");
  });

  it("an extra equal to the main, or on an event without a main, is refused", async () => {
    const a = await newUser("a");
    const [main, extra] = [await newArea(a.id, "Main"), await newArea(a.id, "Extra")];
    const withMain = await newEvent(a, main);
    const noMain = await newEvent(a, null);

    const same = await a.client
      .from("event_extra_areas")
      .insert({ owner_id: a.id, event_id: withMain, life_area_id: main });
    expect(same.error?.code).toBe("22023");
    const orphan = await a.client
      .from("event_extra_areas")
      .insert({ owner_id: a.id, event_id: noMain, life_area_id: extra });
    expect(orphan.error?.code).toBe("22023");
  });

  it("changing the main to an extra removes it; clearing the main removes all", async () => {
    const a = await newUser("a");
    const [main, two, three] = [
      await newArea(a.id, "Main"),
      await newArea(a.id, "Two"),
      await newArea(a.id, "Three"),
    ];
    const ev = await newEvent(a, main);
    const ins = await a.client.from("event_extra_areas").insert([
      { owner_id: a.id, event_id: ev, life_area_id: two },
      { owner_id: a.id, event_id: ev, life_area_id: three },
    ]);
    expect(ins.error).toBeNull();

    expect(
      (await a.client.from("events").update({ life_area_id: two }).eq("id", ev)).error,
    ).toBeNull();
    expect(await extrasOf(a, ev)).toEqual([three]);

    expect(
      (await a.client.from("events").update({ life_area_id: null }).eq("id", ev)).error,
    ).toBeNull();
    expect(await extrasOf(a, ev)).toEqual([]);
  });

  it("set_event_extras replaces the list and skips the main", async () => {
    const a = await newUser("a");
    const [main, two, three, four] = [
      await newArea(a.id, "Main"),
      await newArea(a.id, "Two"),
      await newArea(a.id, "Three"),
      await newArea(a.id, "Four"),
    ];
    const ev = await newEvent(a, main);
    const noMain = await newEvent(a, null);
    expect(
      (await a.client.rpc("set_event_extras", { p_event_ids: [ev], p_area_ids: [four] })).error,
    ).toBeNull();

    const res = await a.client.rpc("set_event_extras", {
      p_event_ids: [ev, noMain],
      p_area_ids: [two, three, main],
    });
    expect(res.error).toBeNull();
    expect(await extrasOf(a, ev)).toEqual([two, three].sort());
    expect(await extrasOf(a, noMain)).toEqual([]);
  });

  it("set_event_extras touches only the caller's events and needs a sign-in", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const [main, extra] = [await newArea(a.id, "Main"), await newArea(a.id, "Extra")];
    const ev = await newEvent(a, main);
    await a.client.rpc("set_event_extras", { p_event_ids: [ev], p_area_ids: [extra] });

    const res = await b.client.rpc("set_event_extras", { p_event_ids: [ev], p_area_ids: [] });
    expect(res.error).toBeNull();
    const anon = await anonClient().rpc("set_event_extras", { p_event_ids: [ev], p_area_ids: [] });
    expect(anon.error).not.toBeNull();
    expect(await extrasOf(a, ev)).toEqual([extra]);
  });
});

describe("area_example_extras", () => {
  const example = (owner: string, main: string | null) => ({
    owner_id: owner,
    title: "gym",
    life_area_id: main,
    vector: [0.1, 0.2],
  });
  const extrasOfExample = async (u: TestUser) =>
    (
      (await u.client.from("area_example_extras").select("life_area_id").eq("title", "gym")).data ??
      []
    )
      .map((r) => r.life_area_id)
      .sort();

  it("set_example_extras replaces the list, skips the main, and is owner-only", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const [main, two, three] = [
      await newArea(a.id, "Main"),
      await newArea(a.id, "Two"),
      await newArea(a.id, "Three"),
    ];
    expect((await a.client.from("area_examples").insert(example(a.id, main))).error).toBeNull();

    await a.client.rpc("set_example_extras", { p_title: "gym", p_area_ids: [three] });
    const res = await a.client.rpc("set_example_extras", {
      p_title: "gym",
      p_area_ids: [two, main],
    });
    expect(res.error).toBeNull();
    expect(await extrasOfExample(a)).toEqual([two]);

    expect((await b.client.from("area_example_extras").select("*")).data).toEqual([]);
    expect(
      (
        await b.client
          .from("area_example_extras")
          .insert({ owner_id: a.id, title: "gym", life_area_id: three })
      ).error,
    ).not.toBeNull();
  });

  it("deleting the example removes its extras", async () => {
    const a = await newUser("a");
    const [main, two] = [await newArea(a.id, "Main"), await newArea(a.id, "Two")];
    await a.client.from("area_examples").insert(example(a.id, main));
    await a.client.rpc("set_example_extras", { p_title: "gym", p_area_ids: [two] });
    expect(await extrasOfExample(a)).toEqual([two]);

    await a.client.from("area_examples").delete().eq("title", "gym");
    const admin = adminClient();
    expect((await admin.from("area_example_extras").select("*").eq("owner_id", a.id)).data).toEqual(
      [],
    );
  });
});
