import { buildCalendar, type CalendarDay } from "@/modules/events/domain";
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
  deps: Pick<
    IntegrationDeps,
    "profiles" | "areas" | "connections" | "sources" | "items" | "events"
  >,
): Promise<CalendarView> {
  const { userId } = requireActor(actor);
  const { timeZone: zone } = await getProfile(actor, deps);
  const window = {
    start: localMidnightInstant(range.from, zone),
    end: localMidnightInstant(range.to, zone),
  };
  const [areas, connections, sources, { events, series, exceptionKeys }, { tasks }] =
    await Promise.all([
      deps.areas.list(userId),
      deps.connections.list(userId),
      // All sources, not only included ones: buildCalendar drops the rest itself.
      deps.sources.list(userId),
      deps.events.listRange(userId, window),
      deps.items.listRange(userId, window),
    ]);
  const linked = [...events, ...series].flatMap((e) => (e.taskId ? [e.taskId] : []));
  const linkedTasks = linked.length ? await deps.items.listByIds(userId, linked) : [];
  const googleConnected = connections.some((c) => c.provider === "google");
  return {
    days: buildCalendar({
      events,
      series,
      exceptionKeys,
      tasks: [...tasks, ...linkedTasks.filter((l) => !tasks.some((t) => t.id === l.id))],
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
