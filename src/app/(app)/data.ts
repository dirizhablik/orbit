import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { createLocalEmbedder } from "@/infrastructure/ai/local-embedder";
import { getActor } from "@/infrastructure/auth/get-actor";
import { GuardedCanvasFeedClient } from "@/infrastructure/canvas/canvas-feed-client";
import { aiConfig } from "@/infrastructure/config/env-schema";
import { serverEnv } from "@/infrastructure/config/server-env";
import { createSecretBox } from "@/infrastructure/crypto/secret-box";
import { SupabaseAreaExampleRepository } from "@/infrastructure/db/area-example-repository";
import { SupabaseBasicsRepository } from "@/infrastructure/db/basics-repository";
import { SupabaseAccountDeleter } from "@/infrastructure/db/account-deleter";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import { SupabaseConnectionRepository } from "@/infrastructure/db/connection-repository";
import { SupabaseSecretStore } from "@/infrastructure/db/connection-secrets-repository";
import type { Database } from "@/infrastructure/db/database.types";
import { SupabasePlaceRepository } from "@/infrastructure/db/place-repository";
import { SupabaseHabitRepository } from "@/infrastructure/db/habit-repository";
import { SupabaseHiddenSuggestionRepository } from "@/infrastructure/db/hidden-suggestion-repository";
import { SupabaseChecklistRepository } from "@/infrastructure/db/checklist-repository";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { SupabaseLifeAreaRepository } from "@/infrastructure/db/life-area-repository";
import { SupabaseProfileRepository } from "@/infrastructure/db/profile-repository";
import { SupabaseEventRepository } from "@/infrastructure/db/event-repository";
import { SupabaseImportRepository } from "@/infrastructure/db/import-repository";
import { SupabaseSyncedItemRepository } from "@/infrastructure/db/synced-item-repository";
import { SupabaseTaskRepository } from "@/infrastructure/db/task-repository";
import { FetchGoogleCalendarClient } from "@/infrastructure/google/google-calendar-client";
import { OpenRouteServiceClient } from "@/infrastructure/maps/openrouteservice-client";
import { logger } from "@/infrastructure/logging/server-logger";
import { createServerSupabase } from "@/infrastructure/supabase/server";
import { assistantContext } from "@/modules/assistant/application";
import { IntegrationError, type IntegrationDeps } from "@/modules/integrations/application/ports";
import { countInbox, getTaskList } from "@/modules/tasks/application/schedule";
import {
  calendarDays,
  getCalendar,
  getConnectionsView,
} from "@/modules/integrations/application/views";
import {
  dismissedNotices,
  getBasicsContext,
  getPlaces,
  getRoutine,
  routineSuggestions,
  notePlaces,
  runLookups,
} from "@/modules/basics/application";
import { pairsInUse } from "@/modules/basics/domain";
import { unsureRows, type UnsureRow } from "@/modules/area-guess/domain";
import { addDays } from "@/modules/events/domain";
import { loadHistory } from "@/modules/insights/application";
import { areaDetail, areaList, meSummary, slippingRows } from "@/modules/insights/domain";
import { listLifeAreas } from "@/modules/life-areas/application/use-cases";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor } from "@/modules/shared/application";
import {
  DomainError,
  InstantSchema,
  LocalDateSchema,
  localDateAt,
  type Instant,
  type LifeAreaId,
  type LocalDate,
} from "@/modules/shared/domain";

/**
 * Composition root for the signed-in app: wires adapters to use cases for this request.
 * A .ts file because ESLint keeps .tsx (pages, components) off infrastructure.
 */
export async function deps() {
  const db = await createServerSupabase();
  return {
    profiles: new SupabaseProfileRepository(db),
    areas: new SupabaseLifeAreaRepository(db),
    habits: new SupabaseHabitRepository(db),
    checklist: new SupabaseChecklistRepository(db),
    hidden: new SupabaseHiddenSuggestionRepository(db),
    deleter: new SupabaseAccountDeleter(),
    connections: new SupabaseConnectionRepository(db),
    sources: new SupabaseCalendarSourceRepository(db),
    items: new SupabaseSyncedItemRepository(db),
    events: new SupabaseEventRepository(db),
    imports: new SupabaseImportRepository(db),
    tasks: new SupabaseTaskRepository(db),
    basics: new SupabaseBasicsRepository(db),
    places: new SupabasePlaceRepository(db),
    ...guessing(db),
  };
}

/** The area-guessing ports; the model loads on first use, once per server process. */
function guessing(db: SupabaseClient<Database>) {
  return {
    embedder: createLocalEmbedder(),
    examples: new SupabaseAreaExampleRepository(db),
    people: new SupabasePeopleRepository(db),
    warn: (event: string, fields: { code: string }) => logger().warn(event, fields),
  };
}

/**
 * Calendar integrations. Throws `integrations_not_configured` without the encryption key
 * (both providers store secrets). The Google client is built on first use, so a server without
 * Google OAuth credentials still syncs Canvas; using Google there throws `google_not_configured`.
 */
export async function integrationDeps(): Promise<IntegrationDeps> {
  return integrationDepsFor(await createServerSupabase());
}

/** Null on a server without the encryption key: no token was stored, so nothing to sync or revoke. */
export async function integrationDepsIfConfigured(): Promise<IntegrationDeps | null> {
  try {
    return await integrationDeps();
  } catch (error) {
    if (error instanceof IntegrationError && error.code === "integrations_not_configured") {
      return null;
    }
    throw error;
  }
}

/**
 * The same wiring on a given client: the signed-in user's, or the admin client for the daily
 * job, where RLS doesn't apply and the repositories' explicit owner filters keep owners apart.
 */
export function integrationDepsFor(db: SupabaseClient<Database>): IntegrationDeps {
  const env = serverEnv();
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new IntegrationError("integrations_not_configured");
  const fixtureOrigin = env.APP_ENV === "test" ? env.CANVAS_FIXTURE_ORIGIN : undefined;

  return {
    connections: new SupabaseConnectionRepository(db),
    secrets: new SupabaseSecretStore(createSecretBox(key)),
    sources: new SupabaseCalendarSourceRepository(db),
    items: new SupabaseSyncedItemRepository(db),
    events: new SupabaseEventRepository(db),
    imports: new SupabaseImportRepository(db),
    get google() {
      const { GOOGLE_OAUTH_CLIENT_ID: clientId, GOOGLE_OAUTH_CLIENT_SECRET: clientSecret } = env;
      if (!clientId || !clientSecret) throw new IntegrationError("google_not_configured");
      return new FetchGoogleCalendarClient(clientId, clientSecret);
    },
    canvas: new GuardedCanvasFeedClient({
      fixture: fixtureOrigin ? { host: "canvas.test", origin: fixtureOrigin } : null,
    }),
    areas: new SupabaseLifeAreaRepository(db),
    profiles: new SupabaseProfileRepository(db),
    ...guessing(db),
  };
}

export async function loadRoutine() {
  return getRoutine(await getActor(), await deps());
}

export async function loadProfile() {
  return getProfile(await getActor(), await deps());
}

/** The AI switch's state. Only the provider's name and training promise leave the server, never the key. */
export async function loadAskOrbitAi() {
  const config = aiConfig(serverEnv());
  return {
    ai: config && { providerName: config.providerName, noTraining: config.noTraining },
    askOrbitAi: (await loadProfileOrSignIn()).preferences.askOrbitAi,
  };
}

/**
 * The profile for a page body. Pages render alongside the layout, so its sign-in gate may not have
 * run yet: signed out (or the account deleted elsewhere) redirects like the layout, not an error.
 */
export async function loadProfileOrSignIn() {
  let profile;
  try {
    profile = await loadProfile();
  } catch (e) {
    if (!(e instanceof DomainError && (e.code === "unauthenticated" || e.code === "not_found"))) {
      throw e;
    }
  }
  if (!profile) redirect("/sign-in"); // outside the try: redirect() throws
  return profile;
}

/** Reads rows only (no secrets), so it works on a server without the encryption key too. */
export async function loadConnections() {
  return getConnectionsView(await getActor(), await deps());
}

/**
 * Synced items on the local days `[from, to)`. Reads rows only, like loadConnections. `asOf` is the
 * server's time just before the read: every save with `savedAt` at or before it is in the days.
 */
export async function loadCalendar(range: { from: LocalDate; to: LocalDate }, now: Instant) {
  const [actor, d] = [await getActor(), await deps()];
  const asOf = Date.now();
  const view = await getCalendar(actor, range, now, d);
  try {
    await notePlaces(requireActor(actor).userId, view.days, d);
  } catch (error) {
    // Remembering places must never take the calendar down; log the code only.
    logger().warn("places.note_failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
  }
  // Real walking times, only with a key. Runs after the page is sent and reads no extra rows.
  const mapsKey = serverEnv().OPENROUTESERVICE_API_KEY;
  if (mapsKey) {
    const maps = new OpenRouteServiceClient(mapsKey);
    const userId = requireActor(actor).userId;
    after(() =>
      runLookups(userId, view.days, {
        places: d.places,
        maps,
        warn: (event, fields) => logger().warn(event, fields),
      }),
    );
  }
  return { ...view, asOf };
}

/**
 * Places and walking times for Settings. Pairs in use come from the days 7 before to 14 after
 * today in the profile's zone, read through loadCalendar (which also notes any new places).
 */
export async function loadPlaces() {
  const zone = (await loadProfile()).timeZone;
  const nowMs = Date.now();
  const today = LocalDateSchema.parse(localDateAt(nowMs, zone));
  const view = await loadCalendar(
    { from: addDays(today, -7), to: addDays(today, 15) },
    InstantSchema.parse(new Date(nowMs).toISOString()),
  );
  const { places, walks } = await getPlaces(await getActor(), await deps());
  return { places, walks, pairs: pairsInUse(view.days, places) };
}

/** "Orbit noticed": the meal times the student keeps moving to, for Settings and Today. */
export async function loadRoutineSuggestions() {
  const [actor, d] = [await getActor(), await deps()];
  return routineSuggestions(actor, InstantSchema.parse(new Date().toISOString()), d);
}

/** Routine, places, walks and the overrides on `[from, to)`, for Today and Week's live basics. */
export async function loadBasicsContext(range: { from: LocalDate; to: LocalDate }) {
  return getBasicsContext(await getActor(), range, await deps());
}

/** The From Orbit notices dismissed on `date`. */
export async function loadDismissedNotices(date: LocalDate) {
  return dismissedNotices(await getActor(), date, await deps());
}

/** The Inbox with a suggested slot for each task; `asOf` as in loadCalendar. */
export async function loadTaskList(now: Instant) {
  const [actor, d] = [await getActor(), await deps()];
  const asOf = Date.now();
  return { ...(await getTaskList(actor, now, d)), asOf };
}

/** How many tasks wait in the Inbox, for its tab badge. */
export async function loadInboxCount(now: Instant) {
  return countInbox(await getActor(), now, await deps());
}

/** One History for this page view, the clock read once, and the profile's time format. */
async function history() {
  const [actor, d] = [await getActor(), await deps()];
  const now = InstantSchema.parse(new Date().toISOString());
  const [h, profile] = await Promise.all([loadHistory(actor, now, d), getProfile(actor, d)]);
  return { actor, d, h, timeFormat: profile.preferences.timeFormat };
}

/**
 * The Areas list and one area's page: `areaId`'s, or the first listed area's when it's null.
 * The page is null when the user has no such area (or no areas).
 */
export async function loadAreas(areaId: LifeAreaId | null) {
  const { h, timeFormat } = await history();
  const list = areaList(h);
  const id = areaId ?? list[0]?.area.id ?? null;
  return {
    list,
    detail: id === null ? null : areaDetail(h, id),
    zone: h.zone,
    now: h.now,
    timeFormat,
  };
}

export async function loadMe() {
  const { h, timeFormat } = await history();
  return { ...meSummary(h), zone: h.zone, now: h.now, timeFormat };
}

/** Today's Slipping rows without the ones dismissed today; `dismissed` is today's notice ids. */
export async function loadSlipping() {
  const { actor, d, h, timeFormat } = await history();
  const dismissed = await dismissedNotices(actor, h.today, d);
  return {
    rows: slippingRows(h, new Set(dismissed)),
    dismissed,
    zone: h.zone,
    now: h.now,
    today: h.today,
    timeFormat,
  };
}

/**
 * "Which area?": the unsure events starting in the 7 days before today through the 7 after, in the
 * profile's zone, newest first, at most 3. Reads rows only, like loadConnections.
 */
export async function loadUnsure(): Promise<UnsureRow[]> {
  const [actor, d] = [await getActor(), await deps()];
  const { timeZone: zone } = await getProfile(actor, d);
  const nowMs = Date.now();
  const today = LocalDateSchema.parse(localDateAt(nowMs, zone));
  const from = addDays(today, -7);
  const { days, areas } = await calendarDays(
    requireActor(actor).userId,
    { from, to: addDays(today, 8) },
    InstantSchema.parse(new Date(nowMs).toISOString()),
    zone,
    d,
  );
  return unsureRows(days, areas, from, zone);
}

/** Everything Ask Orbit's planners read at `now` (the one place it's built); it stays on the server. */
export async function loadAssistantContext(now: Instant) {
  return assistantContext(await getActor(), now, await deps());
}

export async function loadLifeAreas() {
  return listLifeAreas(await getActor(), await deps());
}

export async function isSignedIn() {
  return (await getActor()) !== null;
}
