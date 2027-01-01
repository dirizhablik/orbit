import { describe, expect, it, vi } from "vitest";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { deleteAccount, exportAccountData } from "@/modules/profile/application/account-use-cases";
import type { Actor } from "@/modules/shared/application";
import { DomainError, type UserId } from "@/modules/shared/domain";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";
import {
  FakeBasicsRepository,
  FakeChecklistRepository,
  FakeHabitRepository,
  FakeLifeAreaRepository,
  FakePeopleRepository,
  FakePlaceRepository,
  FakeProfileRepository,
  NOW,
  USER_ID,
} from "./fakes";
import { makeIntegrationDeps, seedImported } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const OTHER = "1c9d8e7f-6a5b-4c3d-8e2f-0a1b2c3d4e5f" as UserId;
const areaDeps = () => ({
  habits: new FakeHabitRepository(),
  people: new FakePeopleRepository(),
  checklist: new FakeChecklistRepository(),
  examples: { list: async () => [], upsert: async () => {}, listAll: async () => [] },
  hidden: { list: async () => [], add: async () => {}, listAll: async () => [] },
  chat: { listAll: async () => [] },
});

describe("deleteAccount", () => {
  it("requires typing delete", async () => {
    const deleter = { deleteUser: vi.fn() };
    await expect(
      deleteAccount(actor, "yes", { deleter, integrations: null }, vi.fn()),
    ).rejects.toMatchObject({
      code: "validation_failed",
    });
    expect(deleter.deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the actor, not an id from input", async () => {
    const deleter = { deleteUser: vi.fn() };
    await deleteAccount(actor, "  Delete ", { deleter, integrations: null }, vi.fn());
    expect(deleter.deleteUser).toHaveBeenCalledExactlyOnceWith(USER_ID);
  });

  it("deleting the account revokes Google first", async () => {
    const integrations = makeIntegrationDeps();
    const google = await integrations.connections.upsert(USER_ID, "google", null, NOW);
    await integrations.secrets.put(USER_ID, google.id, "refresh-1");
    const calls: string[] = [];
    integrations.google.revoke = async (token) => void calls.push(`revoke ${token}`);
    const deleter = { deleteUser: vi.fn(async () => void calls.push("delete")) };

    await deleteAccount(actor, "delete", { deleter, integrations }, vi.fn());

    expect(calls).toEqual(["revoke refresh-1", "delete"]);
  });

  it("a revoke failure is logged by code and the account is still deleted", async () => {
    const integrations = makeIntegrationDeps();
    const google = await integrations.connections.upsert(USER_ID, "google", null, NOW);
    await integrations.secrets.put(USER_ID, google.id, "refresh-1");
    integrations.google.revokeError = new IntegrationError("google_unavailable");
    const deleter = { deleteUser: vi.fn() };
    const log = vi.fn();

    await deleteAccount(actor, "delete", { deleter, integrations }, log);

    expect(log).toHaveBeenCalledExactlyOnceWith("google_unavailable");
    expect(deleter.deleteUser).toHaveBeenCalledExactlyOnceWith(USER_ID);
  });

  it("a storage failure while revoking is logged by code and the account is still deleted", async () => {
    const integrations = makeIntegrationDeps();
    integrations.connections.get = async () => {
      throw new DomainError("storage_failed", "connections read failed: 08006");
    };
    const deleter = { deleteUser: vi.fn() };
    const log = vi.fn();

    await deleteAccount(actor, "delete", { deleter, integrations }, log);

    expect(log).toHaveBeenCalledExactlyOnceWith("storage_failed");
    expect(deleter.deleteUser).toHaveBeenCalledExactlyOnceWith(USER_ID);
  });
});

describe("exportAccountData", () => {
  it("returns only the actor's data", async () => {
    const areas = new FakeLifeAreaRepository();
    await areas.insertMany(USER_ID, DEFAULT_LIFE_AREAS, NOW);
    await areas.insertMany(OTHER, DEFAULT_LIFE_AREAS.slice(0, 2), NOW);
    const result = await exportAccountData(
      actor,
      {
        ...makeIntegrationDeps(),
        profiles: new FakeProfileRepository(),
        areas,
        basics: new FakeBasicsRepository(),
        places: new FakePlaceRepository(),
        ...areaDeps(),
      },
      NOW,
    );
    expect(result.exportedAt).toBe(NOW);
    expect(result.profile.id).toBe(USER_ID);
    expect(result.lifeAreas).toHaveLength(DEFAULT_LIFE_AREAS.length);
    expect(result.lifeAreas.every((a) => a.ownerId === USER_ID)).toBe(true);
  });

  it("export includes connections and synced items but no secrets or tokens", async () => {
    const deps = makeIntegrationDeps();
    const google = await deps.connections.upsert(USER_ID, "google", "sam@example.com", NOW);
    await deps.connections.finishSync(USER_ID, google.id, { ok: true, at: NOW });
    await deps.secrets.put(USER_ID, google.id, "refresh-secret");
    await deps.sources.upsertMany(USER_ID, google.id, [
      {
        externalId: "primary",
        name: "Personal",
        color: "#123456",
        timeZone: null,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);
    const [source] = await deps.sources.list(USER_ID);
    await deps.sources.update(USER_ID, source!.id, {
      syncToken: "sync-token-secret",
      etag: "source-etag-secret",
    });
    await seedImported(deps, source!, "evt-1", {
      title: "Lunch",
      rule: { freq: "daily", interval: 1, end: { kind: "never" } },
    });
    await deps.items.upsertTasks(
      USER_ID,
      source!,
      [{ externalId: "t-1", title: "Essay", due: null }],
      NOW,
    );
    // Another owner's data never leaks into the export.
    const other = await deps.connections.upsert(OTHER, "canvas", null, NOW);
    await deps.sources.upsertMany(OTHER, other.id, [
      {
        externalId: "feed",
        name: "Canvas",
        color: null,
        timeZone: null,
        included: true,
        defaultLifeAreaId: null,
      },
    ]);

    const result = await exportAccountData(
      actor,
      {
        ...deps,
        basics: new FakeBasicsRepository(),
        places: new FakePlaceRepository(),
        ...areaDeps(),
      },
      NOW,
    );

    expect(result.connections).toEqual([
      { provider: "google", status: "active", lastSyncedAt: NOW },
    ]);
    expect(result.calendarSources).toHaveLength(1);
    expect(result.calendarSources[0]).toMatchObject({ name: "Personal", included: true });
    expect(result.events.map((e) => [e.title, e.rule?.freq])).toEqual([["Lunch", "daily"]]);
    expect(result.imports).toMatchObject([
      { provider: "google", calendarName: "Personal", externalId: "evt-1" },
    ]);
    expect(result.tasks.map((t) => t.title)).toEqual(["Essay"]);
    const json = JSON.stringify(result);
    for (const secret of [
      "refresh-secret",
      "sync-token-secret",
      "source-etag-secret",
      "sam@example.com",
    ]) {
      expect(json).not.toContain(secret);
    }
    for (const key of ["syncToken", "etag", "syncStartedAt", "accountLabel", "lastErrorCode"]) {
      expect(json).not.toContain(`"${key}"`);
    }
  });
});
