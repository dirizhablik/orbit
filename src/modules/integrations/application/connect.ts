import { z } from "zod";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  CalendarSourceIdSchema,
  DomainError,
  LifeAreaIdSchema,
  type Instant,
} from "@/modules/shared/domain";
import { parseCanvasFeedUrl, suggestDefaultAreaId, type Connection } from "../domain";
import type { CalendarSourceInput, IntegrationDeps } from "./ports";
import { syncConnection, type SyncDeps } from "./sync";

type ConnectDeps = SyncDeps & Pick<IntegrationDeps, "areas">;

/** OAuth callback: store the refresh token and list the calendars. The primary one starts included. */
export async function completeGoogleConnect(
  actor: Actor | null,
  input: { code: string; verifier: string; redirectUri: string },
  deps: Pick<IntegrationDeps, "google" | "connections" | "secrets" | "sources" | "areas">,
  now: Instant,
): Promise<Connection> {
  const { userId } = requireActor(actor);
  const { refreshToken, email } = await deps.google.exchangeCode(
    input.code,
    input.verifier,
    input.redirectUri,
  );
  const connection = await deps.connections.upsert(userId, "google", email, now);
  await deps.secrets.put(userId, connection.id, refreshToken);

  const calendars = await deps.google.listCalendars(await deps.google.accessToken(refreshToken));
  const [existing, areas] = await Promise.all([
    deps.sources.list(userId, connection.id),
    deps.areas.list(userId),
  ]);
  const previous = new Map(existing.map((s) => [s.externalId, s]));
  await deps.sources.upsertMany(
    userId,
    connection.id,
    calendars.map((calendar): CalendarSourceInput => {
      const kept = previous.get(calendar.externalId);
      return {
        externalId: calendar.externalId,
        name: calendar.name,
        color: calendar.color,
        timeZone: calendar.timeZone,
        included: kept ? kept.included : calendar.primary,
        defaultLifeAreaId: kept
          ? kept.defaultLifeAreaId
          : suggestDefaultAreaId(calendar.name, "google", areas),
      };
    }),
  );
  return connection;
}

/** Validates and test-fetches the feed before storing anything, then syncs it. */
export async function connectCanvas(
  actor: Actor | null,
  url: unknown,
  deps: ConnectDeps,
  now: Instant,
): Promise<Connection> {
  const { userId } = requireActor(actor);
  const feed = parseCanvasFeedUrl(url);
  await deps.canvas.fetch(feed, null);

  const connection = await deps.connections.upsert(userId, "canvas", null, now);
  await deps.secrets.put(userId, connection.id, feed.href);
  const [[kept], areas] = await Promise.all([
    deps.sources.list(userId, connection.id),
    deps.areas.list(userId),
  ]);
  await deps.sources.upsertMany(userId, connection.id, [
    {
      externalId: "feed",
      name: "Canvas",
      color: null,
      timeZone: null,
      included: true,
      defaultLifeAreaId: kept
        ? kept.defaultLifeAreaId
        : suggestDefaultAreaId("Canvas", "canvas", areas),
    },
  ]);
  await syncConnection(userId, connection.id, deps, now);
  return (await deps.connections.get(userId, "canvas")) ?? connection;
}

const SourceChoicesSchema = z.array(
  z.object({
    sourceId: CalendarSourceIdSchema,
    included: z.boolean(),
    defaultLifeAreaId: LifeAreaIdSchema.nullable(),
  }),
);

/** The calendar picker's save. Unticked calendars lose their synced items; Google then re-syncs. */
export async function setCalendarSources(
  actor: Actor | null,
  choices: unknown,
  deps: ConnectDeps,
  now: Instant,
): Promise<void> {
  const { userId } = requireActor(actor);
  const parsed = SourceChoicesSchema.safeParse(choices);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid calendar choices");

  const [sources, areas] = await Promise.all([deps.sources.list(userId), deps.areas.list(userId)]);
  const owned = new Map(sources.map((s) => [s.id as string, s]));
  const areaIds = new Set(areas.map((a) => a.id as string));
  // Check every choice before writing any, so a bad one changes nothing.
  for (const choice of parsed.data) {
    const areaOk = choice.defaultLifeAreaId === null || areaIds.has(choice.defaultLifeAreaId);
    if (!owned.has(choice.sourceId) || !areaOk) {
      throw new DomainError("not_found", "Calendar or area not found");
    }
  }

  for (const { sourceId, included, defaultLifeAreaId } of parsed.data) {
    const toggled = owned.get(sourceId)!.included !== included;
    if (toggled && !included) await deps.items.deleteBySource(userId, sourceId);
    // Any toggle drops the sync cursors, so a re-ticked calendar pulls everything again.
    await deps.sources.update(userId, sourceId, {
      included,
      defaultLifeAreaId,
      ...(toggled && { syncToken: null, etag: null }),
    });
  }

  const google = await deps.connections.get(userId, "google");
  if (google) await syncConnection(userId, google.id, deps, now);
}
