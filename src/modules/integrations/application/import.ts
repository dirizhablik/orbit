import { guessForTitles } from "@/modules/area-guess/application/use-cases";
import { eventInstantRange } from "@/modules/events/domain/event";
import { occurrences } from "@/modules/events/domain/recurrence";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import {
  DomainError,
  type EventId,
  type Instant,
  type InstantRange,
  type LocalDate,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import {
  mapGoogleItem,
  planCanvasImport,
  planGoogleImport,
  type CalendarSource,
  type GoogleItem,
  type ImportedEventDraft,
  type ImportStep,
} from "../domain";
import type { EventRepository, ImportWrite, IntegrationDeps } from "./ports";

export interface ImportContext {
  deps: Pick<
    IntegrationDeps,
    "events" | "imports" | "google" | "areas" | "embedder" | "examples" | "people" | "warn"
  >;
  /** Google only: needed to fetch the instances of a series with an unsupported rule. */
  accessToken?: string;
  window: { timeMin: Instant; timeMax: Instant };
  viewerZone: TimeZoneId;
  now: Instant;
}

type Existing = Awaited<ReturnType<EventRepository["listRange"]>>;

/**
 * Imports the Google items Orbit has never seen. Never updates or deletes an imported event,
 * except an unedited Canvas duplicate its Google copy replaces. Returns events created.
 */
export async function importGoogle(
  ownerId: UserId,
  source: CalendarSource,
  rawItems: unknown[],
  ctx: ImportContext,
): Promise<number> {
  const zone = source.timeZone ?? ctx.viewerZone;
  const items = rawItems.map((raw) => mapGoogleItem(raw, zone));
  const steps = await planGoogle(ownerId, source, items, ctx);
  let count = await commit(ownerId, source, "google", steps, uidsOf(items), ctx.deps);

  const masters = steps.flatMap((s) => (s.kind === "instances" ? [s.seriesExternalId] : []));
  if (masters.length === 0 || ctx.accessToken === undefined) return count;
  // An unsupported rule: each instance in the window is a one-off keyed by its own id.
  const oneOffs: GoogleItem[] = [];
  for (const id of masters) {
    const master = items.find((i) => i.kind === "series" && i.externalId === id);
    const icalUid = master?.kind === "series" ? master.icalUid : null; // instances share it
    const raws = await ctx.deps.google.listInstances(
      ctx.accessToken,
      source.externalId,
      id,
      ctx.window,
    );
    for (const raw of raws) {
      const item = mapGoogleItem(raw, zone);
      if (item.kind !== "occurrence" || item.draft === null) continue;
      oneOffs.push({
        kind: "one_off",
        externalId: item.externalId,
        icalUid,
        draft: item.draft,
      });
    }
  }
  const instanceSteps = await planGoogle(ownerId, source, oneOffs, ctx);
  count += await commit(ownerId, source, "google", instanceSteps, uidsOf(oneOffs), ctx.deps);
  return count;
}

/** Imports the Canvas events Orbit has never seen, skipping duplicates of existing classes. */
export async function importCanvas(
  ownerId: UserId,
  source: CalendarSource,
  drafts: { externalId: string; draft: ImportedEventDraft }[],
  ctx: ImportContext,
): Promise<number> {
  if (drafts.length === 0) return 0;
  const { deps, viewerZone } = ctx;
  const range = rangeOf(ctx.window);
  const [seen, existing, areas] = await Promise.all([
    deps.imports.seen(
      ownerId,
      { provider: "canvas", calendarExternalId: source.externalId },
      drafts.map((d) => d.externalId),
    ),
    deps.events.listRange(ownerId, range),
    deps.areas.list(ownerId),
  ]);
  const others = [
    ...existing.events
      .filter((e) => e.origin?.provider !== "canvas" && !e.cancelled)
      .map((e) => ({ title: e.title, range: eventInstantRange(e.timing, viewerZone) })),
    ...seriesOccurrences(existing, range, viewerZone),
  ];
  const steps = planCanvasImport({
    items: drafts,
    seen,
    existing: others,
    calendar: calendarOf(source, viewerZone),
    areas,
    viewerZone,
  });
  // Canvas's iCal UID is its external id.
  const icalUids = new Map(drafts.map((d) => [d.externalId, d.externalId]));
  return commit(ownerId, source, "canvas", steps, icalUids, deps);
}

async function planGoogle(
  ownerId: UserId,
  source: CalendarSource,
  items: GoogleItem[],
  ctx: ImportContext,
): Promise<ImportStep[]> {
  if (items.length === 0) return [];
  const { deps, viewerZone } = ctx;
  const ids = new Set<string>();
  const icalUids = new Set<string>();
  for (const item of items) {
    if (item.kind === "skip") continue;
    ids.add(item.externalId);
    if (item.kind === "occurrence") ids.add(item.seriesExternalId);
    if ("icalUid" in item && item.icalUid !== null) icalUids.add(item.icalUid);
  }
  const [seen, seenIcalUids, existing, areas] = await Promise.all([
    deps.imports.seen(ownerId, { provider: "google", calendarExternalId: source.externalId }, [
      ...ids,
    ]),
    deps.imports.seenIcalUids(ownerId, [...icalUids], source.externalId),
    deps.events.listRange(ownerId, rangeOf(ctx.window)),
    deps.areas.list(ownerId),
  ]);

  // Masters already seen are skipped by the planner; only their occurrences need the template.
  const seriesById = new Map(existing.series.map((s) => [s.id as string, s]));
  const seriesImportedAt = new Map<
    string,
    { eventId: EventId | null; importedAt: Instant; draft: ImportedEventDraft | null }
  >();
  for (const item of items) {
    if (item.kind !== "occurrence") continue;
    const record = seen.get(item.seriesExternalId);
    if (!record) continue;
    const series = record.eventId === null ? undefined : seriesById.get(record.eventId);
    seriesImportedAt.set(item.seriesExternalId, {
      eventId: record.eventId,
      importedAt: record.importedAt,
      draft: series
        ? {
            timing: series.timing,
            title: series.title,
            notes: series.notes,
            location: series.location,
            meetingLink: series.meetingLink,
            busy: series.busy,
          }
        : null,
    });
  }

  return planGoogleImport({
    items,
    seen,
    seenIcalUids,
    seriesImportedAt,
    canvasCandidates: existing.events
      .filter((e) => e.origin?.provider === "canvas")
      .map((e) => ({
        id: e.id,
        title: e.title,
        range: eventInstantRange(e.timing, viewerZone),
        edited: Date.parse(e.updatedAt) > Date.parse(e.createdAt),
        areas: e.areaSetByUser
          ? { lifeAreaId: e.lifeAreaId, alsoLifeAreaIds: [...e.alsoLifeAreaIds] }
          : null,
      })),
    calendar: calendarOf(source, viewerZone),
    areas,
    viewerZone,
    now: ctx.now,
  });
}

/**
 * One `import_events` call for one calendar's batch: each created event gets its id here, and an
 * exception of a series made in the same batch gets that series' id.
 */
async function commit(
  ownerId: UserId,
  source: CalendarSource,
  provider: ImportWrite["provider"],
  steps: ImportStep[],
  icalUids: Map<string, string | null>,
  deps: ImportContext["deps"],
): Promise<number> {
  const ids = new Map<string, EventId>();
  for (const step of steps) if (step.kind === "create") ids.set(step.key, deps.events.newId());

  const batch = {
    events: [] as NewEvent[],
    imports: [] as ImportWrite[],
    replace: [] as EventId[],
  };
  const written = new Set<string>();
  const write = (externalId: string, eventId: EventId | null) => {
    // The planner gives each key one step; a second would be a planner bug.
    if (written.has(externalId)) throw new Error("import key written twice");
    written.add(externalId);
    batch.imports.push({
      provider,
      calendarExternalId: source.externalId,
      externalId,
      icalUid: icalUids.get(externalId) ?? null,
      calendarSourceId: source.id,
      calendarName: source.name,
      eventId,
    });
  };
  for (const step of steps) {
    if (step.kind === "create") {
      const id = ids.get(step.key)!;
      const recurringEventId =
        step.seriesKey === undefined ? step.event.recurringEventId : ids.get(step.seriesKey);
      if (recurringEventId === undefined) throw new Error("exception without its series");
      batch.events.push({ ...step.event, id, recurringEventId });
      write(step.key, id);
    } else if (step.kind === "record") write(step.key, null);
    else if (step.kind === "replace") batch.replace.push(step.eventId);
    // "wait": not recorded, so it is considered again; "instances": handled by the caller.
  }
  if (batch.imports.length === 0 && batch.replace.length === 0) return 0;
  if (provider === "google") batch.events = await withGuesses(ownerId, source, batch.events, deps);
  return deps.imports.commit(ownerId, batch);
}

/**
 * Google events arrive with their areas guessed, all titles in one embedder call. A failed guess
 * never fails the import: the events keep the planner's area and a later backfill guesses them.
 */
async function withGuesses(
  ownerId: UserId,
  source: CalendarSource,
  events: NewEvent[],
  deps: ImportContext["deps"],
): Promise<NewEvent[]> {
  const { defaultLifeAreaId } = source;
  try {
    const guesses = await guessForTitles(
      ownerId,
      events.map(({ id, title }) => ({ id, title, defaultLifeAreaId })),
      deps,
    );
    return events.map((event) => {
      if (event.areaSetByUser) return event;
      const guess = guesses.get(event.id)!;
      return {
        ...event,
        lifeAreaId: guess.lifeAreaId,
        alsoLifeAreaIds: guess.alsoLifeAreaIds,
        areaGuess: guess.guess,
      };
    });
  } catch (error) {
    deps.warn("area_guess.import_failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return events;
  }
}

/** Occurrences of the stored series in `range`, minus those an exception replaces. */
function seriesOccurrences(existing: Existing, range: InstantRange, viewerZone: TimeZoneId) {
  // An all-day series' starts are dates and a timed one's are instants, so ms keys don't clash.
  const key = (id: EventId, start: Instant | LocalDate) => `${id}|${Date.parse(start)}`;
  const replaced = new Set(
    existing.exceptionKeys.map((k) => key(k.recurringEventId, k.originalStart)),
  );
  return existing.series.flatMap((series) =>
    series.rule === null
      ? []
      : occurrences({ timing: series.timing, rule: series.rule }, range, viewerZone)
          .filter((o) => !replaced.has(key(series.id, o.originalStart)))
          .map((o) => ({ title: series.title, range: eventInstantRange(o.timing, viewerZone) })),
  );
}

const uidsOf = (items: GoogleItem[]) =>
  new Map(items.flatMap((i) => ("icalUid" in i ? [[i.externalId, i.icalUid] as const] : [])));

const rangeOf = (window: ImportContext["window"]): InstantRange => ({
  start: window.timeMin,
  end: window.timeMax,
});

const calendarOf = (source: CalendarSource, viewerZone: TimeZoneId) => ({
  name: source.name,
  defaultLifeAreaId: source.defaultLifeAreaId,
  zone: source.timeZone ?? viewerZone,
});
