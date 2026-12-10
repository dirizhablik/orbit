import { afterEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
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

// Untyped view: these tests loop over tables, which the generated types cannot express.
const loose = (c: unknown) => c as SupabaseClient;
const row = (t: Table, c: Ctx): Record<string, unknown> => rows[t](c);

async function newArea(userId: string): Promise<string> {
  const { data, error } = await adminClient()
    .from("life_areas")
    .insert({
      owner_id: userId,
      name: "Area",
      kind: "custom",
      color: "#112233",
      weight: 5,
      sort_order: 0,
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id;
}

const HABIT_ID = "00000000-0000-4000-8000-0000000000a1";

type Ctx = { owner: string; area: string };
const rows = {
  habits: ({ owner, area }: Ctx) => ({
    id: HABIT_ID,
    owner_id: owner,
    life_area_id: area,
    title: "Run",
    cadence_kind: "per_week",
    cadence_n: 3,
    counting: "both",
  }),
  habit_checkoffs: ({ owner }: Ctx) => ({
    owner_id: owner,
    habit_id: HABIT_ID,
    date: "2026-12-10",
  }),
  people: ({ owner, area }: Ctx) => ({
    owner_id: owner,
    life_area_id: area,
    name: "Sam",
    every_days: 14,
  }),
  checklist_items: ({ owner, area }: Ctx) => ({
    owner_id: owner,
    life_area_id: area,
    text: "Buy shoes",
    sort_order: 0,
  }),
  hidden_suggestions: ({ owner }: Ctx) => ({ owner_id: owner, key: "habit:run" }),
} as const;
// A column an update can change.
const updates = {
  habits: { title: "Hacked" },
  habit_checkoffs: { date: "2026-12-11" },
  people: { name: "Hacked" },
  checklist_items: { done: true },
  hidden_suggestions: { key: "other" },
} as const;
type Table = keyof typeof rows;
const tables = Object.keys(rows) as Table[];

// Parents first, so child rows can reference them.
async function seed(admin: SupabaseClient, ctx: Ctx) {
  for (const t of tables) {
    const { error } = await loose(admin).from(t).insert(row(t, ctx));
    expect(error, t).toBeNull();
  }
}

describe("areas and me tables: row level security", () => {
  it.each(tables)("%s: another user sees, changes and deletes nothing", async (table) => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const ctx = { owner: a.id, area: await newArea(a.id) };
    // Check-offs need A's habit first.
    if (table === "habit_checkoffs") {
      expect((await a.client.from("habits").insert(rows.habits(ctx))).error).toBeNull();
    }
    expect((await loose(a.client).from(table).insert(row(table, ctx))).error).toBeNull();

    expect((await loose(b.client).from(table).select("*")).data).toEqual([]);
    const upd = await loose(b.client)
      .from(table)
      .update(updates[table] as Record<string, unknown>)
      .eq("owner_id", a.id)
      .select();
    expect(upd.data ?? []).toEqual([]);
    const del = await loose(b.client).from(table).delete().eq("owner_id", a.id).select();
    expect(del.data ?? []).toEqual([]);
    expect((await loose(a.client).from(table).select("*")).data).toHaveLength(1);

    // B cannot insert a row owned by A.
    expect((await loose(b.client).from(table).insert(row(table, ctx))).error).not.toBeNull();
  });

  it("a habit cannot point at another user's area, nor a check-off at another user's habit", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const ctxA = { owner: a.id, area: await newArea(a.id) };
    const ctxB = { owner: b.id, area: await newArea(b.id) };
    expect(
      (await b.client.from("habits").insert({ ...rows.habits(ctxB), life_area_id: ctxA.area }))
        .error,
    ).not.toBeNull();
    expect((await a.client.from("habits").insert(rows.habits(ctxA))).error).toBeNull();
    expect(
      (await b.client.from("habit_checkoffs").insert(rows.habit_checkoffs(ctxB))).error,
    ).not.toBeNull();
  });

  it("a habit is checked off once per date", async () => {
    const a = await newUser("a");
    const ctx = { owner: a.id, area: await newArea(a.id) };
    expect((await a.client.from("habits").insert(rows.habits(ctx))).error).toBeNull();
    expect(
      (await a.client.from("habit_checkoffs").insert(rows.habit_checkoffs(ctx))).error,
    ).toBeNull();
    expect(
      (await a.client.from("habit_checkoffs").insert(rows.habit_checkoffs(ctx))).error,
    ).not.toBeNull();
  });

  it("the suggestion log accepts habit_slot and habit_track", async () => {
    const a = await newUser("a");
    for (const kind of ["habit_slot", "habit_track"]) {
      const { error } = await a.client.from("suggestion_log").insert({
        owner_id: a.id,
        kind,
        weekday: 2,
        hour: 15,
        outcome: "accepted",
        date: "2026-12-10",
      });
      expect(error, kind).toBeNull();
    }
  });

  it("deleting a user removes their rows from every new table", async () => {
    const a = await newUser("a");
    const admin = adminClient();
    await seed(admin, { owner: a.id, area: await newArea(a.id) });
    for (const t of tables) {
      const { data } = await admin.from(t).select("*").eq("owner_id", a.id);
      expect(data?.length, t).toBeGreaterThanOrEqual(1);
    }
    await admin.auth.admin.deleteUser(a.id);
    for (const t of tables) {
      const { data } = await admin.from(t).select("*").eq("owner_id", a.id);
      expect(data, t).toEqual([]);
    }
  });
});
