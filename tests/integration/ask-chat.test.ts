import { afterEach, describe, expect, it } from "vitest";
import { SupabaseAskChatRepository } from "@/infrastructure/db/ask-chat-repository";
import { InstantSchema, type UserId } from "@/modules/shared/domain";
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

const answer = (line = "ok") => ({
  ai: false,
  lines: [line],
  note: null,
  asks: false,
  plans: [{ name: null, cards: [], misfits: [] }],
});
const at = (d: number) => InstantSchema.parse(`2027-01-0${d}T10:00:00.000Z`);
const uid = (u: TestUser) => u.id as UserId;
const count = async (id: string) =>
  (
    await adminClient()
      .from("ask_turns")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", id)
  ).count;

describe("ask_turns: row level security", () => {
  it("another user sees, changes and deletes nothing, and cannot insert as the owner", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    await new SupabaseAskChatRepository(a.client).add(uid(a), {
      question: "q",
      answer: answer(),
      createdAt: at(1),
    });

    expect((await b.client.from("ask_turns").select("*")).data).toEqual([]);
    const upd = await b.client
      .from("ask_turns")
      .update({ question: "x" })
      .eq("owner_id", a.id)
      .select();
    expect(upd.data).toEqual([]);
    await b.client.from("ask_turns").delete().eq("owner_id", a.id);
    expect(await count(a.id)).toBe(1);
    const ins = await b.client
      .from("ask_turns")
      .insert({ owner_id: a.id, question: "q", answer: answer() });
    expect(ins.error).not.toBeNull();
  });

  it("refuses a 501-character question", async () => {
    const a = await newUser("long");
    const { error } = await a.client
      .from("ask_turns")
      .insert({ owner_id: a.id, question: "x".repeat(501), answer: answer() });
    expect(error).not.toBeNull();
  });

  it("deleting the user removes their rows", async () => {
    const a = await newUser("gone");
    await new SupabaseAskChatRepository(a.client).add(uid(a), {
      question: "q",
      answer: answer(),
      createdAt: at(1),
    });
    await adminClient().auth.admin.deleteUser(a.id);
    expect(await count(a.id)).toBe(0);
  });
});

describe("SupabaseAskChatRepository", () => {
  it("lists newest first, honouring limit, before and since", async () => {
    const a = await newUser("list");
    const repo = new SupabaseAskChatRepository(a.client);
    for (const d of [1, 2, 3, 4]) {
      await repo.add(uid(a), { question: `q${d}`, answer: answer(), createdAt: at(d) });
    }
    const q = (turns: { question: string }[]) => turns.map((t) => t.question);
    expect(q(await repo.list(uid(a), { limit: 10 }))).toEqual(["q4", "q3", "q2", "q1"]);
    expect(q(await repo.list(uid(a), { limit: 2 }))).toEqual(["q4", "q3"]);
    expect(q(await repo.list(uid(a), { limit: 10, before: at(3) }))).toEqual(["q2", "q1"]);
    expect(q(await repo.list(uid(a), { limit: 10, since: at(3) }))).toEqual(["q4", "q3"]);
    expect(q(await repo.list(uid(a), { limit: 10, since: at(2), before: at(4) }))).toEqual([
      "q3",
      "q2",
    ]);
  });

  it("update changes the user's own turn and returns false for another's", async () => {
    const [a, b] = [await newUser("ua"), await newUser("ub")];
    const [ra, rb] = [
      new SupabaseAskChatRepository(a.client),
      new SupabaseAskChatRepository(b.client),
    ];
    const bid = await rb.add(uid(b), { question: "q", answer: answer("mine"), createdAt: at(1) });
    const aid = await ra.add(uid(a), { question: "q", answer: answer("old"), createdAt: at(1) });

    expect(await ra.update(uid(a), bid, answer("hacked"))).toBe(false);
    expect((await rb.list(uid(b), { limit: 5 }))[0]!.answer.lines).toEqual(["mine"]);
    expect(await ra.update(uid(a), aid, answer("new"))).toBe(true);
    expect((await ra.list(uid(a), { limit: 5 }))[0]!.answer.lines).toEqual(["new"]);
  });

  it("clear removes only the user's rows", async () => {
    const [a, b] = [await newUser("ca"), await newUser("cb")];
    for (const u of [a, b]) {
      await new SupabaseAskChatRepository(u.client).add(uid(u), {
        question: "q",
        answer: answer(),
        createdAt: at(1),
      });
    }
    await new SupabaseAskChatRepository(a.client).clear(uid(a));
    expect([await count(a.id), await count(b.id)]).toEqual([0, 1]);
  });

  it("skips a row whose answer is an older shape", async () => {
    const a = await newUser("old");
    const repo = new SupabaseAskChatRepository(a.client);
    await repo.add(uid(a), { question: "good", answer: answer(), createdAt: at(2) });
    const { error } = await adminClient()
      .from("ask_turns")
      .insert({ owner_id: a.id, question: "old", answer: { old: true }, created_at: at(1) });
    expect(error).toBeNull();
    expect((await repo.list(uid(a), { limit: 10 })).map((t) => t.question)).toEqual(["good"]);
    expect((await repo.listAll(uid(a))).map((t) => t.question)).toEqual(["good"]);
  });
});
