import { requireActor, requireOwned, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  LocalDateSchema,
  canonicalInstant,
  localMidnightInstant,
  type EventId,
  type Instant,
  type InstantRange,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
  type UserId,
} from "@/modules/shared/domain";
import {
  DeleteInputSchema,
  NewEventInputSchema,
  UndoSchema,
  UpdateInputSchema,
  invertWrites,
  occurrences,
  planSeriesEdit,
  type EventPatch,
  type EventRef,
  type EventTiming,
  type Occurrence,
  type RestorableEvent,
  type SeriesEdit,
  type Undo,
  type UndoFields,
} from "../domain";
import type { NewEvent } from "../domain/stored-event";
import type { EditDeps, OwnedEvent, StoredFields } from "./ports";

const DAY_MS = 86_400_000;
const invalid = (message: string) => new DomainError("validation_failed", message);

export async function createEvent(
  actor: Actor | null,
  input: unknown,
  deps: EditDeps,
): Promise<{ id: EventId; undo: Undo }> {
  const { userId } = requireActor(actor);
  const parsed = NewEventInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid event");
  const { timing, ...fields } = parsed.data;
  await checkArea(userId, fields.lifeAreaId, deps);
  const id = deps.events.newId();
  await deps.events.insert(userId, {
    ...fields,
    id,
    timing:
      timing.kind === "timed" ? { ...timing, timeZone: await profileZone(userId, deps) } : timing,
    areaSetByUser: fields.lifeAreaId !== null,
    cancelled: false,
    rule: null,
    recurringEventId: null,
    originalStart: null,
  });
  return { id, undo: { kind: "delete", eventId: id } };
}

export async function updateEvent(
  actor: Actor | null,
  input: unknown,
  deps: EditDeps,
): Promise<{ undo: Undo }> {
  const owner = requireActor(actor);
  const parsed = UpdateInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid event update");
  const { target, patch, scope } = parsed.data;
  const found = scope && scope !== "this" && (await seriesOf(owner, target, deps));
  if (found) {
    await checkArea(owner.userId, patch.lifeAreaId, deps);
    const fields = await toFields(owner.userId, patch, found.chosen.timing, deps);
    return editSeries(owner, found, { kind: "update", fields }, scope, deps);
  }
  const resolved = await resolveTarget(owner, target, deps);
  const { row } = resolved;
  // The database requires an exception to keep its series' kind.
  if (row.recurringEventId !== null && patch.timing && patch.timing.kind !== row.timing.kind) {
    throw invalid("An exception keeps its series' timing kind");
  }
  await checkArea(owner.userId, patch.lifeAreaId, deps);
  const fields = await toFields(owner.userId, patch, row.timing, deps);

  if (!resolved.stored) {
    await deps.events.insert(owner.userId, { ...row, ...fields });
    return { undo: { kind: "delete", eventId: row.id } };
  }
  const previous = Object.fromEntries(
    Object.keys(fields).map((key) => [key, row[key as keyof StoredFields]]),
  ) as UndoFields;
  await deps.events.update(owner.userId, row.id, fields);
  return { undo: { kind: "patch", eventId: row.id, fields: previous } };
}

export async function deleteEvent(
  actor: Actor | null,
  input: unknown,
  deps: EditDeps,
): Promise<{ undo: Undo }> {
  const owner = requireActor(actor);
  const parsed = DeleteInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid event delete");
  const { userId } = owner;
  const { target, scope } = parsed.data;
  const found = scope && scope !== "this" && (await seriesOf(owner, target, deps));
  if (found) return editSeries(owner, found, { kind: "delete" }, scope, deps);
  const resolved = await resolveTarget(owner, target, deps);
  const { row } = resolved;

  if (!resolved.stored) {
    await deps.events.insert(userId, { ...row, cancelled: true });
    return { undo: { kind: "delete", eventId: row.id } };
  }
  // Hard-deleting an exception would bring the series' occurrence back.
  if (row.recurringEventId !== null) {
    const undo: Undo = { kind: "patch", eventId: row.id, fields: { cancelled: row.cancelled } };
    await deps.events.update(userId, row.id, { cancelled: true });
    return { undo };
  }
  const importId = await deps.events.importIdOf(userId, row.id);
  await deps.events.remove(userId, row.id);
  return { undo: { kind: "restore", event: restorable(resolved.row), importId } };
}

export async function undoEdit(actor: Actor | null, input: unknown, deps: EditDeps): Promise<void> {
  const owner = requireActor(actor);
  const parsed = UndoSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid undo");
  const undo = parsed.data;
  // The owner is always the actor; the input never names one. An area id in the fields is held to
  // the owner by the (owner_id, life_area_id) foreign key, archived areas included.
  switch (undo.kind) {
    case "delete": {
      const row = requireOwned(owner, await deps.events.get(undo.eventId));
      if (row.rule !== null) throw invalid("Undo never deletes a series");
      return deps.events.remove(owner.userId, row.id);
    }
    case "patch": {
      const row = requireOwned(owner, await deps.events.get(undo.eventId));
      if (row.rule !== null) throw invalid("Undo never patches a series");
      return deps.events.update(owner.userId, row.id, undo.fields);
    }
    case "restore":
      return deps.events.restore(owner.userId, undo.event, undo.importId);
    case "series":
      // Every row the writes change must be the actor's before anything is written.
      for (const write of undo.writes) {
        if (write.op !== "insert") requireOwned(owner, await deps.events.get(write.id));
      }
      return deps.events.applySeriesWrites(owner.userId, undo.writes);
  }
}

type FoundSeries = { series: OwnedEvent; chosen: Occurrence };

/** The series and occurrence a "following"/"all" edit starts from; null for a one-off. */
async function seriesOf(
  actor: Actor,
  target: EventRef,
  deps: EditDeps,
): Promise<FoundSeries | null> {
  let seriesId = target.kind === "occurrence" ? target.seriesId : null;
  let originalStart = target.kind === "occurrence" ? target.originalStart : null;
  if (target.kind === "event") {
    const row = requireOwned(actor, await deps.events.get(target.id));
    if (row.rule !== null) throw invalid("Series edits target an occurrence");
    if (row.recurringEventId === null || row.originalStart === null) return null;
    seriesId = row.recurringEventId;
    originalStart = row.originalStart;
  }
  const series = requireOwned(actor, await deps.events.get(seriesId!));
  const chosen = await verifiedOccurrence(actor, series, originalStart!, deps);
  return { series, chosen };
}

/** Plans the series edit, applies it in one transaction, and returns the writes that undo it. */
async function editSeries(
  owner: Actor,
  { series, chosen }: FoundSeries,
  change: SeriesEdit["change"],
  scope: "following" | "all",
  deps: EditDeps,
): Promise<{ undo: Undo }> {
  const { userId } = owner;
  const exceptions = await deps.events.seriesExceptions(userId, series.id);
  const writes = planSeriesEdit({
    series,
    exceptions,
    chosen,
    change,
    scope,
    newId: () => deps.events.newId(),
  });
  // The rows as stored, without the owner: Undo never names one.
  const before = new Map(
    [series, ...exceptions].map(({ ownerId: _owner, ...row }) => [row.id, row]),
  );
  const deleted = writes.flatMap((w) => (w.op === "delete" ? [w.id] : []));
  const undo = invertWrites(writes, before, await deps.events.importIdsOf(userId, deleted));
  await deps.events.applySeriesWrites(userId, writes);
  return { undo: { kind: "series", writes: undo } };
}

type Target = { stored: true; row: OwnedEvent } | { stored: false; row: NewEvent };

/** The row an edit applies to: a stored one-off or exception, or a new exception (not yet stored). */
async function resolveTarget(actor: Actor, target: EventRef, deps: EditDeps): Promise<Target> {
  if (target.kind === "event") {
    const row = requireOwned(actor, await deps.events.get(target.id));
    if (row.rule !== null) throw invalid("Series edits come in 3d");
    return { stored: true, row };
  }

  const series = requireOwned(actor, await deps.events.get(target.seriesId));
  const { originalStart } = target;
  const match = await verifiedOccurrence(actor, series, originalStart, deps);

  const existing = await deps.events.findException(actor.userId, series.id, originalStart);
  if (existing) return { stored: true, row: existing };
  const { title, notes, location, meetingLink, busy, lifeAreaId, areaSetByUser } = series;
  return {
    stored: false,
    row: {
      id: deps.events.newId(),
      title,
      notes,
      location,
      meetingLink,
      busy,
      lifeAreaId,
      areaSetByUser,
      timing: match.timing,
      rule: null,
      recurringEventId: series.id,
      originalStart: match.originalStart,
      cancelled: false,
    },
  };
}

/** The occurrence the series generates at exactly `originalStart`, so a forged one is refused. */
async function verifiedOccurrence(
  actor: Actor,
  series: OwnedEvent,
  originalStart: Instant | LocalDate,
  deps: EditDeps,
): Promise<Occurrence> {
  const { rule } = series;
  if (rule === null) throw invalid("Not a repeating event");
  const isDate = LocalDateSchema.safeParse(originalStart).success;
  if (isDate !== (series.timing.kind === "all_day")) throw invalid("Wrong kind of start");

  const zone = await profileZone(actor.userId, deps);
  const match = occurrences(
    { timing: series.timing, rule },
    around(originalStart, isDate, zone),
    zone,
  ).find((o) => o.originalStart === originalStart);
  if (!match) throw invalid("Not an occurrence of this series");
  return match;
}

/** One day either side of the start: for a date, the local midnights in the profile zone. */
function around(start: Instant | LocalDate, isDate: boolean, zone: TimeZoneId): InstantRange {
  const shift = (days: number) => {
    const ms = Date.parse(start) + days * DAY_MS;
    return isDate
      ? localMidnightInstant(new Date(ms).toISOString().slice(0, 10), zone)
      : canonicalInstant(ms);
  };
  return { start: shift(-1), end: shift(1) };
}

async function toFields(
  userId: UserId,
  patch: EventPatch,
  current: EventTiming,
  deps: EditDeps,
): Promise<StoredFields> {
  const { timing, ...rest } = patch;
  const fields = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined),
  ) as StoredFields;
  if (patch.lifeAreaId !== undefined) fields.areaSetByUser = true;
  if (timing?.kind === "all_day") fields.timing = timing;
  else if (timing) {
    // A timed event keeps its zone; all-day turning timed takes the profile's.
    const timeZone = current.kind === "timed" ? current.timeZone : await profileZone(userId, deps);
    fields.timing = { ...timing, timeZone };
  }
  return fields;
}

/** An area must be one of the owner's that isn't archived (`list` returns the active ones). */
async function checkArea(
  userId: UserId,
  lifeAreaId: LifeAreaId | null | undefined,
  deps: EditDeps,
) {
  if (lifeAreaId === null || lifeAreaId === undefined) return;
  const areas = await deps.areas.list(userId);
  if (!areas.some((a) => a.id === lifeAreaId && a.archivedAt === null))
    throw invalid("Unknown area");
}

async function profileZone(userId: UserId, deps: EditDeps): Promise<TimeZoneId> {
  const profile = await deps.profiles.get(userId);
  if (profile === null) throw new DomainError("not_found", "Profile not found");
  return profile.timeZone;
}

function restorable(row: OwnedEvent): RestorableEvent {
  const { id, timing, title, notes, location, meetingLink, busy, cancelled } = row;
  const { lifeAreaId, areaSetByUser, createdAt } = row;
  return {
    id,
    timing,
    title,
    notes,
    location,
    meetingLink,
    busy,
    cancelled,
    lifeAreaId,
    areaSetByUser,
    createdAt,
  };
}
