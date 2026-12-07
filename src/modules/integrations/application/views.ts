import {
  buildAgenda,
  buildCalendar,
  type AgendaDay,
  type CalendarDay,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { getProfile } from "@/modules/profile/application/use-cases";
import { requireActor, type Actor } from "@/modules/shared/application";
import { localMidnightInstant, type Instant, type LocalDate } from "@/modules/shared/domain";
import { syncWindowNotes, type CalendarSource, type Connection } from "../domain";
import type { IntegrationDeps } from "./ports";

export type ConnectionView = Pick<
  Connection,
  "provider" | "status" | "accountLabel" | "lastSyncedAt" | "lastErrorCode"
> & {
  sources: Pick<CalendarSource, "id" | "name" | "color" | "included" | "defaultLifeAreaId">[];
};

/** Settings view: no sync tokens, etags or secrets. */
export async function getConnectionsView(
  actor: Actor | null,
  deps: Pick<IntegrationDeps, "connections" | "sources">,
): Promise<ConnectionView[]> {
  const { userId } = requireActor(actor);
  const [connections, sources] = await Promise.all([
    deps.connections.list(userId),
    deps.sources.list(userId),
  ]);
  return connections.map((c) => ({
    provider: c.provider,
    status: c.status,
    accountLabel: c.accountLabel,
    lastSyncedAt: c.lastSyncedAt,
    lastErrorCode: c.lastErrorCode,
    sources: sources
      .filter((s) => s.connectionId === c.id)
      .map(({ id, name, color, included, defaultLifeAreaId }) => ({
        id,
        name,
        color,
        included,
        defaultLifeAreaId,
      })),
  }));
}

/** Synced items laid out on the local days `[from, to)` in the profile's zone. */
export async function getAgenda(
  actor: Actor | null,
  range: { from: LocalDate; to: LocalDate },
  deps: Pick<IntegrationDeps, "profiles" | "areas" | "connections" | "sources" | "items">,
): Promise<{ connected: boolean; days: AgendaDay[] }> {
  const { userId } = requireActor(actor);
  const { timeZone: zone } = await getProfile(actor, deps);
  const [areas, connections, sources, { events, tasks }] = await Promise.all([
    deps.areas.list(userId),
    deps.connections.list(userId),
    // All sources, not only included ones: buildAgenda drops the rest itself.
    deps.sources.list(userId),
    deps.items.listRange(userId, {
      start: localMidnightInstant(range.from, zone),
      end: localMidnightInstant(range.to, zone),
    }),
  ]);
  return {
    connected: connections.length > 0,
    days: buildAgenda({ events, tasks, sources, areas, from: range.from, to: range.to, zone }),
  };
}

export interface CalendarView {
  days: CalendarDay[];
  areas: LifeArea[];
  googleConnected: boolean;
  /** Today's Due list shows when Canvas is connected, even with nothing due. */
  canvasConnected: boolean;
  /** Empty unless Google is connected and the range leaves its sync window. */
  windowNotes: { before: LocalDate | null; after: LocalDate | null };
}

/** The calendar for the local days `[from, to)` in the profile's zone. Works with nothing connected. */
export async function getCalendar(
  actor: Actor | null,
  range: { from: LocalDate; to: LocalDate },
  now: Instant,
  deps: Pick<IntegrationDeps, "profiles" | "areas" | "connections" | "sources" | "items">,
): Promise<CalendarView> {
  const { userId } = requireActor(actor);
  const { timeZone: zone } = await getProfile(actor, deps);
  const [areas, connections, sources, { events, tasks }] = await Promise.all([
    deps.areas.list(userId),
    deps.connections.list(userId),
    // All sources, not only included ones: buildCalendar drops the rest itself.
    deps.sources.list(userId),
    deps.items.listRange(userId, {
      start: localMidnightInstant(range.from, zone),
      end: localMidnightInstant(range.to, zone),
    }),
  ]);
  const googleConnected = connections.some((c) => c.provider === "google");
  return {
    days: buildCalendar({
      events,
      tasks,
      sources,
      areas,
      from: range.from,
      to: range.to,
      zone,
      now,
    }),
    areas,
    googleConnected,
    canvasConnected: connections.some((c) => c.provider === "canvas"),
    windowNotes: googleConnected
      ? syncWindowNotes(range, now, zone)
      : { before: null, after: null },
  };
}
