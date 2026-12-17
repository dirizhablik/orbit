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
const row = (t: Table, o: string): Record<string, unknown> => rows[t](o);
const loose = (c: unknown) => c as SupabaseClient;

const placeId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

// One valid row per table, plus a column an update can change (null when updates are not allowed).
const rows = {
  routine_settings: (o: string) => ({ owner_id: o, settings: { breakfast: 510 } }),
  places: (o: string) => ({ owner_id: o, name: "Library", key: "library", source: "seen" }),
  basic_overrides: (o: string) => ({
    owner_id: o,
    date: "2026-12-09",
    meal: "lunch",
    skipped: true,
  }),
  sleep_overrides: (o: string) => ({
    owner_id: o,
    night: "2026-12-09",
    bed_minute: 60,
    wake_minute: 540,
  }),
  notice_dismissals: (o: string) => ({ owner_id: o, notice_id: "late:1", date: "2026-12-09" }),
  suggestion_log: (o: string) => ({
    owner_id: o,
    kind: "snack",
    weekday: 2,
    hour: 15,
    outcome: "accepted",
    date: "2026-12-09",
  }),
} as const;
const updates = {
  routine_settings: { settings: { breakfast: 520 } },
  places: { name: "Hacked" },
  basic_overrides: { skipped: false, moved_minute: 600 },
  sleep_overrides: { bed_minute: 90 },
  notice_dismissals: { notice_id: "other" },
  suggestion_log: { outcome: "dismissed" },
} as const;
type Table = keyof typeof rows;
const tables = Object.keys(rows) as Table[];

describe("autopilot tables: row level security", () => {
  it.each(tables)("%s: another user sees, changes and deletes nothing", async (table) => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const ins = await loose(a.client).from(table).insert(row(table, a.id));
    expect(ins.error).toBeNull();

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
    expect((await loose(b.client).from(table).insert(row(table, a.id))).error).not.toBeNull();
  });

  it("sleep_overrides refuses an off-step or out-of-range minute", async () => {
    const a = await newUser("a");
    for (const bad of [{ bed_minute: 61 }, { wake_minute: 1440 }, { bed_minute: -15 }]) {
      const res = await a.client
        .from("sleep_overrides")
        .insert({ ...rows.sleep_overrides(a.id), ...bad });
      expect(res.error).not.toBeNull();
    }
  });

  it("suggestion_log is insert and read only for its owner", async () => {
    const a = await newUser("a");
    expect(
      (await a.client.from("suggestion_log").insert(rows.suggestion_log(a.id))).error,
    ).toBeNull();
    const before = (await a.client.from("suggestion_log").select("*")).data;
    expect(before).toHaveLength(1);
    const upd = await a.client
      .from("suggestion_log")
      .update({ outcome: "ignored" })
      .eq("owner_id", a.id)
      .select();
    expect(upd.data ?? []).toEqual([]);
    const del = await a.client.from("suggestion_log").delete().eq("owner_id", a.id).select();
    expect(del.data ?? []).toEqual([]);
    expect((await a.client.from("suggestion_log").select("*")).data).toEqual(before);
  });

  it("a user has one Home, and walks only join their own places", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    const place = (o: string, n: number, extra = {}) => ({
      id: placeId(n),
      owner_id: o,
      name: `P${n}`,
      key: `p${n}`,
      source: "you",
      ...extra,
    });
    expect(
      (await a.client.from("places").insert(place(a.id, 1, { is_home: true }))).error,
    ).toBeNull();
    expect(
      (await a.client.from("places").insert(place(a.id, 2, { is_home: true }))).error,
    ).not.toBeNull();
    expect((await a.client.from("places").insert(place(a.id, 3))).error).toBeNull();
    expect(
      (await b.client.from("places").insert(place(b.id, 4, { is_home: true }))).error,
    ).toBeNull();

    const walk = (o: string, x: number, y: number) => ({
      owner_id: o,
      place_a: placeId(x),
      place_b: placeId(y),
      minutes: 10,
      source: "you",
    });
    expect((await a.client.from("place_walks").insert(walk(a.id, 1, 3))).error).toBeNull();
    // B's walk pointing at A's place, and a walk the wrong way round, both fail.
    expect((await b.client.from("place_walks").insert(walk(b.id, 1, 4))).error).not.toBeNull();
    expect((await a.client.from("place_walks").insert(walk(a.id, 3, 1))).error).not.toBeNull();
    expect((await b.client.from("place_walks").select("*")).data).toEqual([]);
  });

  it("deleting a user removes their rows from every table", async () => {
    const a = await newUser("a");
    const admin = adminClient();
    for (const table of tables)
      expect((await loose(admin).from(table).insert(row(table, a.id))).error, table).toBeNull();
    const places = await admin.from("places").insert([
      { id: placeId(5), owner_id: a.id, name: "X", key: "x", source: "you" },
      { id: placeId(6), owner_id: a.id, name: "Y", key: "y", source: "you" },
    ]);
    expect(places.error).toBeNull();
    const walk = await admin.from("place_walks").insert({
      owner_id: a.id,
      place_a: placeId(5),
      place_b: placeId(6),
      minutes: 5,
      source: "you",
    });
    expect(walk.error).toBeNull();
    // Every table holds a row first, so the empty reads below can't pass for nothing written.
    for (const table of [...tables, "place_walks"] as const) {
      const { data } = await loose(admin).from(table).select("*").eq("owner_id", a.id);
      expect(data?.length, table).toBeGreaterThanOrEqual(1);
    }

    await admin.auth.admin.deleteUser(a.id);

    for (const table of [...tables, "place_walks"] as const) {
      const { data } = await loose(admin).from(table).select("*").eq("owner_id", a.id);
      expect(data, table).toEqual([]);
    }
  });
});
