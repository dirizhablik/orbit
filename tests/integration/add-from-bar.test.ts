import { afterEach, describe, expect, it } from "vitest";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { SupabaseTaskRepository } from "@/infrastructure/db/task-repository";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import type { Actor } from "@/modules/shared/application";
import { TimeZoneIdSchema, type Instant, type UserId } from "@/modules/shared/domain";
import { addFromBar } from "@/modules/tasks/application/add-from-bar";
import { undoTask } from "@/modules/tasks/application/use-cases";
import { adminClient, createTestUser } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

// Wednesday 2026-12-09, 3pm in New York.
const NOW = "2026-12-09T20:00:00.000Z" as Instant;

const created: string[] = [];
afterEach(async () => {
  const admin = adminClient();
  const results = await Promise.all(created.splice(0).map((id) => admin.auth.admin.deleteUser(id)));
  for (const { error } of results) {
    if (error && error.status !== 404 && error.code !== "user_not_found") throw error;
  }
});

async function setUp(label: string) {
  const user: TestUser = await createTestUser(label);
  created.push(user.id);
  const userId = user.id as UserId;
  const profiles = new SupabaseProfileRepository(user.client);
  await profiles.update(userId, { timeZone: TimeZoneIdSchema.parse("America/New_York") });
  const deps = {
    profiles,
    areas: new SupabaseLifeAreaRepository(user.client),
    tasks: new SupabaseTaskRepository(user.client),
    events: new SupabaseEventRepository(user.client),
    sources: new SupabaseCalendarSourceRepository(user.client),
    items: new SupabaseSyncedItemRepository(user.client),
    basics: new SupabaseBasicsRepository(user.client),
    places: new SupabasePlaceRepository(user.client),
  };
  const actor: Actor = { kind: "user", userId };
  return { user, deps, actor };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("addFromBar against the database", () => {
  it("creates the task and its block for the actor only", async () => {
    const a = await setUp("a");
    const b = await setUp("b");
    const result = await addFromBar(a.actor, { text: "gym sunday 10am 1h" }, a.deps, NOW);

    const task = await a.user.client.from("tasks").select().eq("id", result.id).single();
    expect(task.data).toMatchObject({ owner_id: a.user.id, title: "Gym", estimate_minutes: 60 });
    const event = await a.user.client.from("events").select().eq("id", result.eventId!).single();
    expect(event.data).toMatchObject({ owner_id: a.user.id, task_id: result.id });
    expect(Date.parse(event.data!.start_at!)).toBe(Date.parse("2026-12-13T15:00:00Z"));
    expect((await b.user.client.from("tasks").select().eq("id", result.id)).data).toEqual([]);
    expect((await b.user.client.from("events").select().eq("id", result.eventId!)).data).toEqual(
      [],
    );
  });

  it("refuses another user's combined Undo and deletes nothing; the owner's removes both", async () => {
    const a = await setUp("a");
    const b = await setUp("b");
    const { id, eventId, undo } = await addFromBar(
      a.actor,
      { text: "gym sunday 10am 1h" },
      a.deps,
      NOW,
    );

    expect(await code(undoTask(b.actor, undo, b.deps))).toBe("not_found");
    expect(await a.deps.tasks.get(a.actor.userId, id)).not.toBeNull();
    expect(await a.deps.events.get(eventId!)).not.toBeNull();

    await undoTask(a.actor, undo, a.deps);
    expect(await a.deps.tasks.get(a.actor.userId, id)).toBeNull();
    expect(await a.deps.events.get(eventId!)).toBeNull();
  });

  it("uses a crafted start only on the read day", async () => {
    const a = await setUp("a");
    const onDay = await addFromBar(
      a.actor,
      { text: "gym sunday 10am 1h", start: "2026-12-13T19:00:00Z" },
      a.deps,
      NOW,
    );
    expect(Date.parse(onDay.start!)).toBe(Date.parse("2026-12-13T19:00:00Z"));
    const offDay = await addFromBar(
      a.actor,
      { text: "run sunday 9am 1h", start: "2026-12-20T19:00:00Z" },
      a.deps,
      NOW,
    );
    expect(Date.parse(offDay.start!)).toBe(Date.parse("2026-12-13T14:00:00Z"));
    const event = await a.user.client.from("events").select().eq("id", offDay.eventId!).single();
    expect(Date.parse(event.data!.start_at!)).toBe(Date.parse("2026-12-13T14:00:00Z"));
  });

  it("suggests from the routine's wake, and never in a night shift's sleep", async () => {
    const a = await setUp("a");
    const day = await addFromBar(a.actor, { text: "read sunday 30m" }, a.deps, NOW);
    expect(Date.parse(day.start!)).toBe(Date.parse("2026-12-13T13:00:00Z")); // 08:00, was 09:00

    // Up 15:00, bed 07:00, no heavy work after 05:00: off 05:00 to 15:00.
    const shift = { ...DEFAULT_ROUTINE, up: 900, bed: 420, heavyAfter: 300 };
    await a.deps.basics.routine.save(a.actor.userId, shift);
    const early = await addFromBar(a.actor, { text: "read sunday 1h" }, a.deps, NOW);
    expect(Date.parse(early.start!)).toBe(Date.parse("2026-12-13T05:00:00Z")); // 00:00
    // 01:00-05:00 ends right where off hours start; the next block waits for 15:00 or later
    // (lunch, kept out of sleep, may follow the wake).
    const edge = await addFromBar(a.actor, { text: "write sunday 4h" }, a.deps, NOW);
    expect(Date.parse(edge.start!)).toBe(Date.parse("2026-12-13T06:00:00Z")); // 01:00
    const late = await addFromBar(a.actor, { text: "run sunday 2h" }, a.deps, NOW);
    expect(Date.parse(late.start!)).toBeGreaterThanOrEqual(Date.parse("2026-12-13T20:00:00Z"));
  });
});
