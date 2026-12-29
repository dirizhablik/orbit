import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { SupabaseAreaExampleRepository } from "@/infrastructure/db/area-example-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { answerArea, backfillGuesses } from "@/modules/area-guess/application/use-cases";
import type { EventId, LifeAreaId, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser, guessingDeps } from "./helpers";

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

async function newArea(user: TestUser, name: string): Promise<LifeAreaId> {
  const { data, error } = await user.client
    .from("life_areas")
    .insert({ owner_id: user.id, name, kind: "custom", color: "#112233", weight: 5, sort_order: 0 })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id as LifeAreaId;
}

async function newEvent(user: TestUser, title: string, extra = {}): Promise<EventId> {
  const { data, error } = await user.client
    .from("events")
    .insert({
      owner_id: user.id,
      title,
      start_at: "2026-12-14T15:00:00Z",
      end_at: "2026-12-14T16:00:00Z",
      time_zone: "UTC",
      ...extra,
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id as EventId;
}

const owner = (user: TestUser) => user.id as UserId;
const example = (title: string, lifeAreaId: LifeAreaId | null, vector = [0.1, 0.2]) => ({
  title,
  lifeAreaId,
  alsoLifeAreaIds: [],
  vector,
});

describe("SupabaseAreaExampleRepository", () => {
  it("keeps the newest answer per title and lists newest first", async () => {
    const a = await newUser("a");
    const repo = new SupabaseAreaExampleRepository(a.client);
    const [gym, work] = [await newArea(a, "Gym"), await newArea(a, "Work")];

    await repo.upsert(owner(a), example("deadlift", gym));
    await repo.upsert(owner(a), example("standup", work));
    await repo.upsert(owner(a), {
      title: "deadlift",
      lifeAreaId: work,
      alsoLifeAreaIds: [gym],
      vector: [0.5, 0.25],
    });

    expect(await repo.list(owner(a))).toEqual([
      { title: "deadlift", lifeAreaId: work, alsoLifeAreaIds: [gym], vector: [0.5, 0.25] },
      { title: "standup", lifeAreaId: work, alsoLifeAreaIds: [], vector: [0.1, 0.2] },
    ]);
    expect(await repo.listAll(owner(a))).toEqual([
      { title: "deadlift", lifeAreaId: work, alsoLifeAreaIds: [gym] },
      { title: "standup", lifeAreaId: work, alsoLifeAreaIds: [] },
    ]);
  });

  it("an example stores and lists three extras", async () => {
    const a = await newUser("a");
    const repo = new SupabaseAreaExampleRepository(a.client);
    const main = await newArea(a, "Main");
    const three = [await newArea(a, "X1"), await newArea(a, "X2"), await newArea(a, "X3")];
    await repo.upsert(owner(a), { ...example("gym with sam", main), alsoLifeAreaIds: three });

    const [listed] = await repo.list(owner(a));
    expect([...listed!.alsoLifeAreaIds].sort()).toEqual([...three].sort());
    const [all] = await repo.listAll(owner(a));
    expect([...all!.alsoLifeAreaIds].sort()).toEqual([...three].sort());

    // A new main that was an extra leaves the list.
    await repo.upsert(owner(a), { ...example("gym with sam", three[0]!), alsoLifeAreaIds: three });
    expect((await repo.list(owner(a)))[0]).toMatchObject({ lifeAreaId: three[0] });
    expect([...(await repo.list(owner(a)))[0]!.alsoLifeAreaIds].sort()).toEqual(
      [three[1], three[2]].sort(),
    );
  });

  it("an answer of no area and an empty vector (embedder down) are stored as given", async () => {
    const a = await newUser("a");
    const repo = new SupabaseAreaExampleRepository(a.client);
    await repo.upsert(owner(a), example("nap", null, []));
    expect(await repo.list(owner(a))).toEqual([example("nap", null, [])]);
  });

  it("two users' examples are separate, even on the admin client", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    await new SupabaseAreaExampleRepository(a.client).upsert(owner(a), example("gym", null));
    await new SupabaseAreaExampleRepository(b.client).upsert(owner(b), example("gym", null, [1]));

    expect(await new SupabaseAreaExampleRepository(b.client).list(owner(a))).toEqual([]);
    const admin = new SupabaseAreaExampleRepository(adminClient());
    expect(await admin.list(owner(a))).toEqual([example("gym", null)]);
    expect(await admin.list(owner(b))).toEqual([example("gym", null, [1])]);
  });
});

describe("guessing on the database", () => {
  const deps = (user: TestUser) => ({
    events: new SupabaseEventRepository(user.client),
    areas: new SupabaseLifeAreaRepository(user.client),
    ...guessingDeps(user.client),
  });

  it("an answer on an imported event keeps updated_at and re-sorts the same title elsewhere", async () => {
    const a = await newUser("a");
    const [gym, work] = [await newArea(a, "Gym"), await newArea(a, "Work")];
    const imported = await newEvent(a, "Deadlift");
    const { error } = await a.client.from("imports").insert({
      owner_id: a.id,
      provider: "google",
      calendar_external_id: "cal-1",
      calendar_name: "Main",
      external_id: randomUUID(),
      event_id: imported,
    });
    expect(error).toBeNull();
    const same = await newEvent(a, "deadlift!", { area_guess: "unsure", life_area_id: work });
    const mine = await newEvent(a, "deadlift", { life_area_id: work, area_set_by_user: true });

    const result = await answerArea(
      { kind: "user", userId: owner(a) },
      { eventId: imported, lifeAreaId: gym, alsoLifeAreaIds: [work] },
      deps(a),
    );

    expect(result).toEqual({ updated: 2 });
    const { data } = await a.client
      .from("events")
      .select(
        "id, life_area_id, area_guess, area_set_by_user, created_at, updated_at, event_extra_areas(life_area_id)",
      )
      .order("created_at");
    const byId = new Map(data!.map((r) => [r.id, r]));
    expect(byId.get(imported)).toMatchObject({
      life_area_id: gym,
      event_extra_areas: [{ life_area_id: work }],
      area_guess: null,
      area_set_by_user: true,
    });
    expect(byId.get(imported)!.updated_at).toBe(byId.get(imported)!.created_at);
    expect(byId.get(same)).toMatchObject({
      life_area_id: gym,
      event_extra_areas: [{ life_area_id: work }],
      area_guess: "confident",
      area_set_by_user: false,
    });
    expect(byId.get(mine)).toMatchObject({ life_area_id: work, area_guess: null });
    expect(await new SupabaseAreaExampleRepository(a.client).list(owner(a))).toEqual([
      { title: "deadlift", lifeAreaId: gym, alsoLifeAreaIds: [work], vector: [] },
    ]);
  });

  it("the backfill guesses unsorted events once, skipping task blocks and Canvas items", async () => {
    const a = await newUser("a");
    const work = await newArea(a, "Work");
    const repo = new SupabaseAreaExampleRepository(a.client);
    await repo.upsert(owner(a), example("standup", work));
    const orbit = await newEvent(a, "Standup");
    const canvas = await newEvent(a, "Standup", {
      start_at: "2026-12-15T15:00:00Z",
      end_at: "2026-12-15T16:00:00Z",
    });
    await a.client.from("imports").insert({
      owner_id: a.id,
      provider: "canvas",
      calendar_external_id: "feed",
      calendar_name: "Canvas",
      external_id: randomUUID(),
      event_id: canvas,
    });

    const task = await a.client
      .from("tasks")
      .insert({ owner_id: a.id, title: "Standup", source: "orbit" })
      .select("id")
      .single();
    expect(task.error).toBeNull();
    const block = await newEvent(a, "Standup", {
      start_at: "2026-12-16T15:00:00Z",
      end_at: "2026-12-16T16:00:00Z",
      task_id: task.data!.id,
    });

    expect(await backfillGuesses(owner(a), deps(a))).toEqual({ guessed: 1 });
    expect(await backfillGuesses(owner(a), deps(a))).toEqual({ guessed: 0 });
    const { data } = await a.client.from("events").select("id, life_area_id, area_guess");
    expect(new Map(data!.map((r) => [r.id, [r.life_area_id, r.area_guess]]))).toEqual(
      new Map([
        [orbit, [work, "confident"]],
        [canvas, [null, null]],
        [block, [null, null]],
      ]),
    );
  });
});
