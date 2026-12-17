import { afterEach, describe, expect, it } from "vitest";
import { adminClient, createTestUser } from "./helpers";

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

const example = (owner: string, area: string | null, extra = {}) => ({
  owner_id: owner,
  title: "gym",
  life_area_id: area,
  vector: [0.1, 0.2],
  ...extra,
});

const timed = {
  start_at: "2026-12-14T15:00:00Z",
  end_at: "2026-12-14T16:00:00Z",
  time_zone: "UTC",
};
const newEvent = async (u: TestUser, extra = {}) => {
  const { data, error } = await u.client
    .from("events")
    .insert({ owner_id: u.id, title: "Lecture", ...timed, ...extra })
    .select("id, created_at, updated_at")
    .single();
  expect(error).toBeNull();
  return data!;
};
const stamps = async (u: TestUser, id: string) =>
  (await u.client.from("events").select("created_at, updated_at").eq("id", id).single()).data!;

describe("area_examples: row level security", () => {
  it("another user sees, changes and deletes nothing, and cannot insert as the owner", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const area = await newArea(a.id);
    expect((await a.client.from("area_examples").insert(example(a.id, area))).error).toBeNull();

    expect((await b.client.from("area_examples").select("*")).data).toEqual([]);
    const upd = await b.client
      .from("area_examples")
      .update({ life_area_id: null })
      .eq("owner_id", a.id)
      .select();
    expect(upd.data ?? []).toEqual([]);
    const del = await b.client.from("area_examples").delete().eq("owner_id", a.id).select();
    expect(del.data ?? []).toEqual([]);
    expect((await a.client.from("area_examples").select("*")).data).toHaveLength(1);
    expect((await b.client.from("area_examples").insert(example(a.id, area))).error).not.toBeNull();
  });

  it("an example cannot point at another user's area", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const theirs = await newArea(a.id);
    expect(
      (await b.client.from("area_examples").insert(example(b.id, theirs))).error,
    ).not.toBeNull();
    const mine = await newArea(b.id);
    expect(
      (
        await b.client
          .from("area_examples")
          .insert(example(b.id, mine, { also_life_area_id: theirs }))
      ).error,
    ).not.toBeNull();
  });

  it("the also area differs from the primary", async () => {
    const a = await newUser("a");
    const area = await newArea(a.id);
    const res = await a.client
      .from("area_examples")
      .insert(example(a.id, area, { also_life_area_id: area }));
    expect(res.error).not.toBeNull();
  });

  it("deleting a user removes their examples", async () => {
    const a = await newUser("a");
    const admin = adminClient();
    expect((await admin.from("area_examples").insert(example(a.id, null))).error).toBeNull();
    await admin.auth.admin.deleteUser(a.id);
    expect((await admin.from("area_examples").select("*").eq("owner_id", a.id)).data).toEqual([]);
  });
});

describe("events: also area and guess state", () => {
  it("an also area equal to the primary is refused", async () => {
    const a = await newUser("a");
    const area = await newArea(a.id);
    const res = await a.client.from("events").insert({
      owner_id: a.id,
      title: "x",
      ...timed,
      life_area_id: area,
      also_life_area_id: area,
    });
    expect(res.error).not.toBeNull();
  });

  it("an also area of another user is refused", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const theirs = await newArea(a.id);
    const res = await b.client
      .from("events")
      .insert({ owner_id: b.id, title: "x", ...timed, also_life_area_id: theirs });
    expect(res.error).not.toBeNull();
  });

  it("area_guess accepts only confident, unsure, none", async () => {
    const a = await newUser("a");
    const ev = await newEvent(a, { area_guess: "unsure" });
    expect(
      (
        await a.client
          .from("events")
          .update({ area_guess: "maybe" as never })
          .eq("id", ev.id)
      ).error,
    ).not.toBeNull();
  });

  it("setting only areas and the guess, even as the user, keeps updated_at; a title change bumps it", async () => {
    const a = await newUser("a");
    const [one, two] = [await newArea(a.id, "One"), await newArea(a.id, "Two")];
    const ev = await newEvent(a);
    const set = await a.client
      .from("events")
      .update({
        life_area_id: one,
        also_life_area_id: two,
        area_guess: "confident",
        area_set_by_user: true,
      })
      .eq("id", ev.id);
    expect(set.error).toBeNull();
    const t = await stamps(a, ev.id);
    expect(t.updated_at).toBe(t.created_at);

    await a.client.from("events").update({ title: "Mine" }).eq("id", ev.id);
    const t2 = await stamps(a, ev.id);
    expect(t2.updated_at > t2.created_at).toBe(true);
  });
});

describe("events: area columns", () => {
  it("changing only the also area, or only the guess, keeps updated_at", async () => {
    const a = await newUser("a");
    const [one, two] = [await newArea(a.id, "One"), await newArea(a.id, "Two")];
    const ev = await newEvent(a, { life_area_id: one });
    for (const change of [{ also_life_area_id: two }, { area_guess: "unsure" }]) {
      const res = await a.client.from("events").update(change).eq("id", ev.id).select("id");
      expect(res.data).toHaveLength(1);
      const t = await stamps(a, ev.id);
      expect(t.updated_at, JSON.stringify(change)).toBe(t.created_at);
    }
  });

  it("apply_series_edit and restore_event write the also area and the guess", async () => {
    const a = await newUser("a");
    const [one, two] = [await newArea(a.id, "One"), await newArea(a.id, "Two")];
    const ev = await newEvent(a, { life_area_id: one });
    const edit = await a.client.rpc("apply_series_edit", {
      p_writes: [
        { op: "update", id: ev.id, fields: { also_life_area_id: two, area_guess: "unsure" } },
      ],
    } as never);
    expect(edit.error).toBeNull();
    const read = () =>
      a.client.from("events").select("also_life_area_id, area_guess").eq("id", ev.id).single();
    expect((await read()).data).toEqual({ also_life_area_id: two, area_guess: "unsure" });

    const row = (await a.client.from("events").select("*").eq("id", ev.id).single()).data!;
    await a.client.from("events").delete().eq("id", ev.id);
    const restored = await a.client.rpc("restore_event", {
      p_event: row,
      p_import_id: null as never,
    });
    expect(restored.error).toBeNull();
    expect((await read()).data).toEqual({ also_life_area_id: two, area_guess: "unsure" });
  });
});

describe("suggestion_log: routine and ask", () => {
  it("accepts the new kinds and outcomes", async () => {
    const a = await newUser("a");
    const rows = [
      { kind: "routine", outcome: "accepted" },
      { kind: "ask", outcome: "ai" },
      { kind: "ask", outcome: "rules" },
    ];
    for (const r of rows) {
      const { error } = await a.client
        .from("suggestion_log")
        .insert({ owner_id: a.id, ...r, weekday: 2, hour: 15, date: "2026-12-10" });
      expect(error, `${r.kind}/${r.outcome}`).toBeNull();
    }
  });
});
