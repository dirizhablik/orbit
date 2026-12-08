import { beforeEach, describe, expect, it, vi } from "vitest";
import { disconnect, revokeAllConnections } from "@/modules/integrations/application/disconnect";
import { IntegrationError } from "@/modules/integrations/application/ports";
import type { Provider } from "@/modules/integrations/domain";
import type { Actor } from "@/modules/shared/application";
import { NOW, USER_ID } from "./fakes";
import { makeIntegrationDeps, seedImported, type FakeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };

let deps: FakeIntegrationDeps;
beforeEach(() => {
  deps = makeIntegrationDeps();
});

async function seed(provider: Provider, secret: string) {
  const connection = await deps.connections.upsert(USER_ID, provider, null, NOW);
  await deps.secrets.put(USER_ID, connection.id, secret);
  await deps.sources.upsertMany(USER_ID, connection.id, [
    {
      externalId: "cal",
      name: "Cal",
      color: null,
      timeZone: null,
      included: true,
      defaultLifeAreaId: null,
    },
  ]);
  await deps.items.upsertTasks(
    USER_ID,
    deps.sources.rows[0]!,
    [{ externalId: "t", title: "T", due: null }],
    NOW,
  );
  return connection;
}

describe("disconnect", () => {
  it("revokes at Google then deletes; imported events and import rows stay", async () => {
    await seed("google", "refresh-1");
    await seedImported(deps, deps.sources.rows[0]!, "e1");
    const log = vi.fn();

    await disconnect(actor, "google", deps, log);

    expect(deps.google.revoked).toEqual(["refresh-1"]);
    expect(log).not.toHaveBeenCalled();
    expect(deps.connections.rows).toEqual([]);
    expect(deps.secrets.values.size).toBe(0);
    expect(deps.sources.rows).toEqual([]);
    expect(deps.items.tasks).toEqual([]);
    expect(deps.events.rows).toHaveLength(1);
    expect(deps.imports.rows).toEqual([
      expect.objectContaining({ externalId: "e1", calendarSourceId: null }),
    ]);
  });

  it("a revoke failure is logged by code and still deletes", async () => {
    await seed("google", "refresh-1");
    deps.google.revokeError = new IntegrationError("google_unavailable");
    const log = vi.fn();

    await disconnect(actor, "google", deps, log);

    expect(log).toHaveBeenCalledExactlyOnceWith("google_unavailable");
    expect(deps.connections.rows).toEqual([]);
  });

  it("Canvas disconnect deletes without calling Google", async () => {
    await seed("canvas", "https://school.instructure.com/feeds/calendars/user_a.ics");
    const revoke = vi.spyOn(deps.google, "revoke");

    await disconnect(actor, "canvas", deps, vi.fn());

    expect(revoke).not.toHaveBeenCalled();
    expect(deps.connections.rows).toEqual([]);
  });

  it("rejects an unknown provider and requires an actor", async () => {
    await expect(disconnect(actor, "outlook", deps, vi.fn())).rejects.toMatchObject({
      code: "validation_failed",
    });
    await expect(disconnect(null, "google", deps, vi.fn())).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});

describe("revokeAllConnections", () => {
  it("revokes Google when connected and leaves deletion to the account deleter", async () => {
    await seed("google", "refresh-1");
    const log = vi.fn();

    await revokeAllConnections(USER_ID, deps, log);

    expect(deps.google.revoked).toEqual(["refresh-1"]);
    expect(deps.connections.rows).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
  });

  it("does nothing without a Google connection", async () => {
    await revokeAllConnections(USER_ID, deps, vi.fn());
    expect(deps.google.revoked).toEqual([]);
  });
});
