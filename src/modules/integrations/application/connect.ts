import { z } from "zod";
import type { AreaUpdate } from "@/modules/area-guess/application/ports";
import { guessForTitles } from "@/modules/area-guess/application/use-cases";
import type { LifeArea } from "@/modules/life-areas/domain";
import { requireActor, type Actor } from "@/modules/shared/application";
import {
  CalendarSourceIdSchema,
  DomainError,
  LifeAreaIdSchema,
  type EventId,
  type Instant,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import {
  parseCanvasFeedUrl,
  resolveAreaId,
  suggestDefaultAreaId,
  type Connection,
} from "../domain";
import { IntegrationError, type IntegrationDeps } from "./ports";
import { mergeGoogleCalendars, syncConnection, type SyncDeps } from "./sync";

/** OAuth callback: store the refresh token and list the calendars. The primary one starts included. */
export async function completeGoogleConnect(
  actor: Actor | null,
  input: { code: string; verifier: string; redirectUri: string },
  deps: Pick<
    IntegrationDeps,
    "google" | "connections" | "secrets" | "sources" | "areas" | "imports"
  >,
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
  await mergeGoogleCalendars(userId, connection.id, calendars, deps);
  return connection;
}

/** Validates and test-fetches the feed before storing anything, then syncs it. */
export async function connectCanvas(
  actor: Actor | null,
  url: unknown,
  deps: SyncDeps,
  now: Instant,
): Promise<Connection> {
  const { userId } = requireActor(actor);
  let feed: URL;
  try {
    feed = parseCanvasFeedUrl(url);
  } catch {
    throw new IntegrationError("canvas_not_a_feed"); // its own code, so the action can say why
  }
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
  if (!kept) {
    // A feed disconnected before: its imports point at the new source again.
    const [source] = await deps.sources.list(userId, connection.id);
    if (source) {
      await deps.imports.relinkSource(
        userId,
        { provider: "canvas", calendarExternalId: source.externalId },
        source.id,
      );
    }
  }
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

/**
 * The calendar picker's save. Unticking stops imports (events stay; Canvas due items go); a new
 * default area re-applies to the calendar's events whose area the user hasn't set.
 */
export async function setCalendarSources(
  actor: Actor | null,
  choices: unknown,
  deps: SyncDeps,
  now: Instant,
): Promise<void> {
  const { userId } = requireActor(actor);
  const parsed = SourceChoicesSchema.safeParse(choices);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid calendar choices");

  const [sources, areas, google] = await Promise.all([
    deps.sources.list(userId),
    deps.areas.list(userId),
    deps.connections.get(userId, "google"),
  ]);
  const owned = new Map(sources.map((s) => [s.id as string, s]));
  const areaIds = new Set(areas.filter((a) => a.archivedAt === null).map((a) => a.id as string));
  // Check every choice before writing any, so a bad one changes nothing.
  for (const choice of parsed.data) {
    const areaOk = choice.defaultLifeAreaId === null || areaIds.has(choice.defaultLifeAreaId);
    if (!owned.has(choice.sourceId) || !areaOk) {
      throw new DomainError("not_found", "Calendar or area not found");
    }
  }

  for (const { sourceId, included, defaultLifeAreaId } of parsed.data) {
    const before = owned.get(sourceId)!;
    const toggled = before.included !== included;
    if (toggled && !included) await deps.items.deleteBySource(userId, sourceId);
    if (before.defaultLifeAreaId !== defaultLifeAreaId) {
      const events = await deps.events.listAutoArea(userId, before.id);
      const guessed = before.connectionId === google?.id;
      await deps.events.setAreas(
        userId,
        await areasFor(userId, guessed, events, defaultLifeAreaId, areas, deps),
      );
    }
    // Any toggle drops the sync cursors, so a re-ticked calendar pulls everything again.
    await deps.sources.update(userId, sourceId, {
      included,
      defaultLifeAreaId,
      ...(toggled && { syncToken: null, etag: null }),
    });
  }

  if (google) await syncConnection(userId, google.id, deps, now);
}

/** A Google calendar's events are guessed again with the new default; Canvas items take it as is. */
async function areasFor(
  userId: UserId,
  guessed: boolean,
  events: { id: EventId; title: string }[],
  defaultLifeAreaId: LifeAreaId | null,
  areas: LifeArea[],
  deps: SyncDeps,
): Promise<AreaUpdate[]> {
  if (!guessed) {
    return events.map((e) => ({
      id: e.id,
      lifeAreaId: resolveAreaId(e.title, { defaultLifeAreaId }, areas),
      alsoLifeAreaIds: [],
      guess: null,
    }));
  }
  const guesses = await guessForTitles(
    userId,
    events.map((e) => ({ ...e, defaultLifeAreaId })),
    deps,
  );
  return [...guesses].map(([id, g]) => ({
    id,
    lifeAreaId: g.lifeAreaId,
    alsoLifeAreaIds: g.alsoLifeAreaIds,
    guess: g.guess,
  }));
}
