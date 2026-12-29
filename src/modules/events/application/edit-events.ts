import { guessEvents, learnArea } from "@/modules/area-guess/application/use-cases";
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
  areaIdsOf,
  endNotBefore,
  endOfDay,
  invertWrites,
  occurrences,
  planSeriesEdit,
  planStopSeries,
  startOnRule,
  type EventPatch,
  type EventRef,
  type EventTiming,
  type Occurrence,
  type RepeatRule,
  type RestorableEvent,
  type SeriesFields,
  type SeriesWrite,
  type Undo,
  type UndoFields,
} from "../domain";
import type { NewEvent } from "../domain/stored-event";
import type { EditDeps, GuessingEditDeps, OwnedEvent, StoredFields } from "./ports";

const DAY_MS = 86_400_000;
const invalid = (message: string) => new DomainError("validation_failed", message);

export async function createEvent(
  actor: Actor | null,
  input: unknown,
  deps: GuessingEditDeps,
): Promise<{ id: EventId; undo: Undo }> {
  const { userId } = requireActor(actor);
  const parsed = NewEventInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid event");
  const { timing: picked, rule: given, areaPicked, ...fields } = parsed.data;
  await checkAreas(userId, areasOf(fields), deps);
  const id = deps.events.newId();
  const timing: EventTiming =
    picked.kind === "timed" ? { ...picked, timeZone: await profileZone(userId, deps) } : picked;
  const rule = given ? withUntil(given, timing) : null;
  const start = rule ? startOnRule(timing, rule) : timing;
  // A caller's area (the editor's, a planner's) is kept, never guessed over; only a pick teaches.
  const areaSetByUser = fields.lifeAreaId !== null;
  await deps.events.insert(userId, {
    ...fields,
    id,
    timing: start,
    alsoLifeAreaIds: fields.alsoLifeAreaIds ?? [],
    areaGuess: null,
    areaSetByUser,
    taskId: null,
    cancelled: false,
    rule: rule && endNotBefore(rule, start),
    recurringEventId: null,
    originalStart: null,
    ...(!areaSetByUser && (await guessed(userId, { id, title: fields.title }, deps))),
  });
  if (areaSetByUser && areaPicked) {
    const { title, lifeAreaId, alsoLifeAreaIds = [] } = fields;
    await learned(userId, { title, lifeAreaId, alsoLifeAreaIds }, deps);
  }
  // A "delete" Undo refuses a series row; a new series is undone by a series Undo.
  const undo: Undo = rule
    ? { kind: "series", writes: [{ op: "delete", id }] }
    : { kind: "delete", eventId: id };
  return { id, undo };
}

export async function updateEvent(
  actor: Actor | null,
  input: unknown,
  deps: GuessingEditDeps,
): Promise<{ undo: Undo }> {
  const owner = requireActor(actor);
  const parsed = UpdateInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Invalid event update");
  const { target, scope } = parsed.data;
  const { rule, ...rest } = parsed.data.patch;
  // "Does not repeat" (null) is the stop below, or nothing to do on a one-off.
  const patch: EventPatch = rule ? { ...rest, rule } : rest;
  // A hand-set area teaches Orbit the title the event has after the save.
  const done = async (result: { undo: Undo }, title: string) => {
    if (patch.lifeAreaId !== undefined) {
      const sorted = { lifeAreaId: patch.lifeAreaId, alsoLifeAreaIds: patch.alsoLifeAreaIds ?? [] };
      await learned(owner.userId, { title: patch.title ?? title, ...sorted }, deps);
    }
    return result;
  };
  const wide = scope === "following" || scope === "all";
  const found = (wide || rule !== undefined) && (await seriesOf(owner, target, deps));
  if (found) {
    const { series } = found;
    await checkAreas(owner.userId, areasOf(patch), deps, series);
    const fields = await toFields(owner.userId, patch, found.chosen.timing, deps);
    // A renamed series is guessed again, but never over areas the user set.
    const renamed =
      fields.title !== undefined && fields.title !== series.title && !fields.areaSetByUser;
    const guessFor = (row: OwnedEvent) =>
      renamed && !row.areaSetByUser
        ? guessed(owner.userId, { id: series.id, title: fields.title! }, deps)
        : null;
    if (rule === null && !wide) {
      // The stop's fields land only on the one-off it leaves (exceptions go, the series just ends),
      // which takes the chosen occurrence's exception's values, else the series'.
      const exceptions = await deps.events.seriesExceptions(owner.userId, series.id);
      const key = Date.parse(found.chosen.originalStart);
      const own = exceptions.find((e) => Date.parse(e.originalStart!) === key);
      const stopFields = { ...fields, ...(await guessFor(own ?? series)) };
      const stop = await editSeries(
        owner,
        found,
        (s) => planStopSeries({ ...s, fields: stopFields, newId: deps.events.newId() }),
        deps,
      );
      return done(stop, (own ?? series).title);
    }
    if (!wide) throw invalid("A new rule applies to following or all events");
    if (rule === null) throw invalid("Does not repeat applies to this event only");
    const change = { kind: "update", fields } as const;
    const newId = () => deps.events.newId();
    // Exceptions keep their areas; a split's new series takes the guess unless it is user-set.
    const guess = await guessFor(series);
    const edited = await editSeries(
      owner,
      found,
      (s) => withSeriesGuess(planSeriesEdit({ ...s, change, scope, newId }), series.id, guess),
      deps,
    );
    return done(edited, series.title);
  }
  const resolved = await resolveTarget(owner, target, deps);
  const { row } = resolved;
  // The database requires an exception to keep its series' kind.
  if (row.recurringEventId !== null && patch.timing && patch.timing.kind !== row.timing.kind) {
    throw invalid("An exception keeps its series' timing kind");
  }
  // A task's block is timed: an all-day one would leave the task with no block.
  if (row.taskId !== null && patch.timing && patch.timing.kind !== "timed") {
    throw invalid("A task's block stays timed");
  }
  await checkAreas(owner.userId, areasOf(patch), deps, row);
  const fields = await toFields(owner.userId, patch, row.timing, deps);
  if (Object.keys(fields).length === 0) throw invalid("Nothing to change");
  // A new title is guessed again unless the user set the area. An exception goes by its series' calendar.
  if (
    fields.title !== undefined &&
    fields.title !== row.title &&
    !fields.areaSetByUser &&
    !row.areaSetByUser
  ) {
    const id = row.recurringEventId ?? row.id;
    const guess = await guessed(owner.userId, { id, title: fields.title }, deps);
    Object.assign(fields, guess);
  }

  // Only a stored one-off gets here with a rule: occurrences and exceptions were found above.
  if (fields.rule && resolved.stored) {
    const timing = startOnRule(fields.timing ?? row.timing, fields.rule);
    if (timing !== row.timing) fields.timing = timing;
    fields.rule = endNotBefore(fields.rule, timing);
    const writes: SeriesWrite[] = [{ op: "update", id: row.id, fields }];
    return done(await applyWrites(owner, [resolved.row], writes, deps), row.title);
  }
  if (!resolved.stored) {
    await deps.events.insert(owner.userId, { ...row, ...fields });
    return done({ undo: { kind: "delete", eventId: row.id } }, row.title);
  }
  const previous = Object.fromEntries(
    Object.keys(fields).map((key) => [key, row[key as keyof StoredFields]]),
  ) as UndoFields;
  await deps.events.update(owner.userId, row.id, fields);
  return done({ undo: { kind: "patch", eventId: row.id, fields: previous } }, row.title);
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
  if (found) {
    const newId = () => deps.events.newId();
    const change = { kind: "delete" } as const;
    return editSeries(owner, found, (s) => planSeriesEdit({ ...s, change, scope, newId }), deps);
  }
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

type Planner = (found: FoundSeries & { exceptions: OwnedEvent[] }) => SeriesWrite[];

/** Loads the series' exceptions, plans the writes, and applies them (see `applyWrites`). */
async function editSeries(
  owner: Actor,
  found: FoundSeries,
  plan: Planner,
  deps: EditDeps,
): Promise<{ undo: Undo }> {
  const exceptions = await deps.events.seriesExceptions(owner.userId, found.series.id);
  const writes = plan({ ...found, exceptions });
  return applyWrites(owner, [found.series, ...exceptions], writes, deps);
}

/** Applies the writes to `rows` in one transaction, and returns the writes that undo them. */
async function applyWrites(
  owner: Actor,
  rows: readonly OwnedEvent[],
  writes: SeriesWrite[],
  deps: EditDeps,
): Promise<{ undo: Undo }> {
  const { userId } = owner;
  // The rows as stored, without the owner: Undo never names one.
  const before = new Map(rows.map(({ ownerId: _owner, ...row }) => [row.id, row]));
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
  const { alsoLifeAreaIds, areaGuess } = series;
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
      alsoLifeAreaIds,
      areaGuess,
      areaSetByUser,
      taskId: null,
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

/** The patch as stored fields; a rule (never null here) gets its `until` as `withUntil` stores it. */
async function toFields(
  userId: UserId,
  patch: EventPatch,
  current: EventTiming,
  deps: EditDeps,
): Promise<StoredFields & Pick<SeriesFields, "rule">> {
  const { timing, rule, ...rest } = patch;
  const fields = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined),
  ) as StoredFields & Pick<SeriesFields, "rule">;
  // The user's areas replace the guess; extras left out go (one could equal the new main).
  if (patch.lifeAreaId !== undefined) {
    const alsoLifeAreaIds = patch.alsoLifeAreaIds ?? [];
    Object.assign(fields, { areaSetByUser: true, areaGuess: null, alsoLifeAreaIds });
  }
  if (timing?.kind === "all_day") fields.timing = timing;
  else if (timing) {
    // A timed event keeps its zone; all-day turning timed takes the profile's.
    const timeZone = current.kind === "timed" ? current.timeZone : await profileZone(userId, deps);
    fields.timing = { ...timing, timeZone };
  }
  if (rule) fields.rule = withUntil(rule, fields.timing ?? current);
  return fields;
}

/**
 * A picked end date (`until`) on a timed event is the end of that date in the event's zone; an
 * all-day event's must be a date (the card always sends one).
 */
function withUntil(rule: RepeatRule, timing: EventTiming): RepeatRule {
  const { end } = rule;
  if (end.kind !== "until") return rule;
  const date = LocalDateSchema.safeParse(end.until);
  if (timing.kind === "all_day" && !date.success) throw invalid("An all-day rule ends on a date");
  if (timing.kind !== "timed" || !date.success) return rule;
  return { ...rule, end: { kind: "until", until: endOfDay(date.data, timing.timeZone) } };
}

/** The areas a patch names: its main and every extra. */
const areasOf = (patch: EventPatch) => [patch.lifeAreaId, ...(patch.alsoLifeAreaIds ?? [])];

/**
 * Each area must be one of the owner's that isn't archived (`list` returns archived ones too;
 * filter here), unless the event already has it: the editor sends every area when one changes.
 */
async function checkAreas(
  userId: UserId,
  ids: readonly (LifeAreaId | null | undefined)[],
  deps: EditDeps,
  current?: { lifeAreaId: LifeAreaId | null; alsoLifeAreaIds: readonly LifeAreaId[] },
) {
  const kept = current ? areaIdsOf(current) : [];
  const given = ids.filter((id) => id !== null && id !== undefined && !kept.includes(id));
  if (given.length === 0) return;
  const areas = await deps.areas.list(userId);
  if (!given.every((id) => areas.some((a) => a.id === id && a.archivedAt === null)))
    throw invalid("Unknown area");
}

/** A hand-set area teaches Orbit the title (`learnArea`). Learning never fails a save. */
async function learned(
  userId: UserId,
  sorted: Parameters<typeof learnArea>[1],
  deps: GuessingEditDeps,
): Promise<void> {
  try {
    await learnArea(userId, sorted, deps);
  } catch (error) {
    deps.warn("area_guess.learn_failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
  }
}

/**
 * Puts a renamed series' guess on its series rows only: the stored series when the edit renames it
 * (a "following" cut only ends the old one, which keeps its title), and a new series a cut inserts.
 */
function withSeriesGuess(
  writes: SeriesWrite[],
  seriesId: EventId,
  guess: StoredFields | null,
): SeriesWrite[] {
  if (guess === null) return writes;
  return writes.map((w) => {
    if (w.op === "update" && w.id === seriesId && w.fields.title !== undefined) {
      return { ...w, fields: { ...w.fields, ...guess } };
    }
    if (w.op === "insert" && w.row.rule !== null && !w.row.areaSetByUser) {
      return { ...w, row: { ...w.row, ...guess } };
    }
    return w;
  });
}

/**
 * Orbit's areas for an event the user hasn't sorted (`id` names the event whose calendar counts).
 * Guessing never fails a save: on failure the guess is left empty, so a backfill tries again.
 */
async function guessed(
  userId: UserId,
  event: { id: EventId; title: string },
  deps: GuessingEditDeps,
): Promise<StoredFields> {
  try {
    const [guess] = await guessEvents(userId, [event], deps);
    if (!guess) return {}; // a Canvas item keeps its calendar's area
    const { lifeAreaId, alsoLifeAreaIds } = guess;
    return { lifeAreaId, alsoLifeAreaIds, areaGuess: guess.guess };
  } catch (error) {
    deps.warn("area_guess.failed", {
      code: error instanceof DomainError ? error.code : "unexpected",
    });
    return { areaGuess: null };
  }
}

async function profileZone(userId: UserId, deps: EditDeps): Promise<TimeZoneId> {
  const profile = await deps.profiles.get(userId);
  if (profile === null) throw new DomainError("not_found", "Profile not found");
  return profile.timeZone;
}

function restorable(row: OwnedEvent): RestorableEvent {
  const { id, timing, title, notes, location, meetingLink, busy, cancelled } = row;
  const { lifeAreaId, alsoLifeAreaIds, areaGuess, areaSetByUser, taskId, createdAt } = row;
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
    alsoLifeAreaIds,
    areaGuess,
    areaSetByUser,
    taskId,
    createdAt,
  };
}
