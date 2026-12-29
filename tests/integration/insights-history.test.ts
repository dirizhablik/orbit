import { afterEach, describe, expect, it } from "vitest";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseChecklistRepository } from "@/infrastructure/db/checklist-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseHabitRepository } from "@/infrastructure/db/habit-repository";
import { SupabaseHiddenSuggestionRepository } from "@/infrastructure/db/hidden-suggestion-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { SupabaseTaskRepository } from "@/infrastructure/db/task-repository";
import { loadHistory } from "@/modules/insights/application";
import type { Instant, LocalDate, UserId } from "@/modules/shared/domain";
import { adminClient, createTestUser } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => adminClient().auth.admin.deleteUser(id)));
});
async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  created.push(user.id);
  return user;
}

function depsFor(user: TestUser) {
  const db = user.client;
  return {
    profiles: new SupabaseProfileRepository(db),
    areas: new SupabaseLifeAreaRepository(db),
    sources: new SupabaseCalendarSourceRepository(db),
    items: new SupabaseSyncedItemRepository(db),
    events: new SupabaseEventRepository(db),
    basics: new SupabaseBasicsRepository(db),
    places: new SupabasePlaceRepository(db),
    habits: new SupabaseHabitRepository(db),
    people: new SupabasePeopleRepository(db),
    checklist: new SupabaseChecklistRepository(db),
    tasks: new SupabaseTaskRepository(db),
    hidden: new SupabaseHiddenSuggestionRepository(db),
  };
}

// Thursday; the profile zone defaults to UTC, weeks start on Monday.
const NOW = "2026-12-10T12:00:00Z" as Instant;

async function seed(user: TestUser, title: string) {
  const event = (start: string, end: string, name = title) => ({
    owner_id: user.id,
    title: name,
    start_at: start,
    end_at: end,
    time_zone: "UTC",
  });
  const events = await user.client.from("events").insert([
    event("2026-12-02T10:00:00Z", "2026-12-02T11:00:00Z"),
    event("2026-12-10T11:00:00Z", "2026-12-10T13:00:00Z", `${title} now`), // in progress
    event("2026-12-12T10:00:00Z", "2026-12-12T11:00:00Z", `${title} soon`),
  ]);
  expect(events.error).toBeNull();
  const tasks = await user.client.from("tasks").insert([
    {
      owner_id: user.id,
      title: `${title} done`,
      source: "orbit",
      status: "done",
      completed_at: "2026-12-03T09:00:00Z",
    },
    {
      owner_id: user.id,
      title: `${title} long ago`,
      source: "orbit",
      status: "done",
      completed_at: "2026-09-01T09:00:00Z",
    },
  ]);
  expect(tasks.error).toBeNull();
}

describe("loadHistory", () => {
  it("reads only the user's window: past spans, upcoming, last week's completed task", async () => {
    const alice = await newUser("hist-a");
    const bob = await newUser("hist-b");
    await seed(alice, "Alice");
    await seed(bob, "Bob");
    const deps = depsFor(alice);
    await deps.hidden.add(alice.id as UserId, "track:x:run");
    await deps.hidden.add(alice.id as UserId, "track:x:run"); // twice keeps one row
    const row = { kind: "snack", lifeAreaId: null, hour: 15, outcome: "dismissed" } as const;
    await deps.basics.log.add(alice.id as UserId, {
      ...row,
      weekday: 2,
      date: "2026-12-08" as LocalDate,
    });
    await deps.basics.log.add(alice.id as UserId, {
      ...row,
      weekday: 2,
      date: "2026-09-01" as LocalDate,
    });

    const h = await loadHistory({ kind: "user", userId: alice.id as UserId }, NOW, deps);

    expect(h.weeks[0]!.start).toBe("2026-10-12");
    expect(h.past.map((s) => [s.title, s.end])).toEqual([
      ["Alice", "2026-12-02T11:00:00.000Z"],
      ["Alice now", NOW],
    ]);
    expect(h.upcoming.map((s) => s.title)).toEqual(["Alice soon"]);
    expect(h.completed.map((t) => t.title)).toEqual(["Alice done"]);
    expect([...h.hidden]).toEqual(["track:x:run"]);
    expect(h.log).toEqual([{ kind: "snack", weekday: 2, outcome: "dismissed" }]);
    // The event happening now is busy for slots; meals and walks join it.
    expect(h.busy).toContainEqual({ start: "2026-12-10T11:00:00Z", end: "2026-12-10T13:00:00Z" });
    expect(h.off).toEqual([
      [0, 480],
      [1320, 1440],
    ]);
  });
});
