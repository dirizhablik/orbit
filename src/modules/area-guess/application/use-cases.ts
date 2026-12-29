import { z } from "zod";
import type { EventEditRepository } from "@/modules/events/application/ports";
import { ExtraAreasSchema, extrasFor } from "@/modules/events/domain/edit";
import { normalizeTitle } from "@/modules/insights/domain/track";
import { requireActor, requireOwned, type Actor } from "@/modules/shared/application";
import {
  DomainError,
  EventIdSchema,
  LifeAreaIdSchema,
  type EventId,
  type LifeAreaId,
  type UserId,
} from "@/modules/shared/domain";
import { guessAreas, type AreaGuess } from "../domain";
import type { AreaUpdate, GuessDeps, GuessPassDeps } from "./ports";

const BATCH = 100;
const EXAMPLE_TITLE_MAX = 300; // area_examples.title's check

const codeOf = (error: unknown) => (error instanceof DomainError ? error.code : "unexpected");

/**
 * Guesses each event's areas. The titles without an exact example and the active area names go
 * to the embedder in one call; if it's down, the guesses go on without meaning (logged once).
 */
export async function guessForTitles<Id extends string = EventId>(
  ownerId: UserId,
  items: readonly { id: Id; title: string; defaultLifeAreaId: LifeAreaId | null }[],
  deps: GuessDeps,
): Promise<Map<Id, AreaGuess>> {
  if (items.length === 0) return new Map();
  const [allAreas, examples, people] = await Promise.all([
    deps.areas.list(ownerId),
    deps.examples.list(ownerId),
    deps.people.list(ownerId),
  ]);
  const areas = allAreas.filter((a) => a.archivedAt === null);
  const usable = (id: LifeAreaId | null) => id === null || areas.some((a) => a.id === id);
  // An exact example decides on its own (step 1), so those titles skip the embedder.
  const known = new Set(
    examples.filter((e) => usable(e.lifeAreaId)).map((e) => normalizeTitle(e.title)),
  );
  const titles = [...new Set(items.map((i) => i.title))].filter(
    (t) => !known.has(normalizeTitle(t)),
  );

  const titleVectors = new Map<string, number[]>();
  const areaVectors = new Map<LifeAreaId, number[]>();
  let embedFailed = false;
  if (titles.length > 0) {
    try {
      const vectors = await deps.embedder.embed([...titles, ...areas.map((a) => a.name)]);
      titles.forEach((t, i) => titleVectors.set(t, vectors[i]!));
      areas.forEach((a, i) => areaVectors.set(a.id, vectors[titles.length + i]!));
    } catch (error) {
      embedFailed = true;
      deps.warn("area_guess.embedder_unavailable", { code: codeOf(error) });
    }
  }
  return new Map(
    items.map((item) => {
      const guess = guessAreas({
        title: item.title,
        titleVector: titleVectors.get(item.title) ?? null,
        defaultLifeAreaId: item.defaultLifeAreaId,
        areas,
        areaVectors,
        examples,
        people,
      });
      // Only meaning was left to try: leave it unguessed so backfill retries once the model works.
      return [
        item.id,
        embedFailed && guess.guess === "none" && !known.has(normalizeTitle(item.title))
          ? { ...guess, guess: null }
          : guess,
      ];
    }),
  );
}

/**
 * Guesses the owner's events that have no stored guess yet (made before guessing existed, or whose
 * guess failed), 100 at a time. Idempotent: a guessed event isn't listed again. Trusted callers only.
 */
export async function backfillGuesses(
  ownerId: UserId,
  deps: GuessPassDeps,
): Promise<{ guessed: number }> {
  return { guessed: await guessPages(ownerId, deps, { unsortedOnly: true, title: null }) };
}

const AnswerSchema = z
  .object({
    eventId: EventIdSchema,
    lifeAreaId: LifeAreaIdSchema.nullable(),
    alsoLifeAreaIds: ExtraAreasSchema,
  })
  .strict()
  .refine((a) => extrasFor(a.lifeAreaId, a.alsoLifeAreaIds).length === a.alsoLifeAreaIds.length);

/**
 * The user sorts an event (a "Which area?" answer or a hand-set area; `lifeAreaId: null` is "no
 * area"). Sets its areas as the user's, saves the title as an example, and re-guesses the user's
 * other unsorted events with the same title. Returns the events updated, this one included.
 */
export async function answerArea(
  actor: Actor | null,
  input: unknown,
  deps: GuessPassDeps & { events: Pick<EventEditRepository, "get" | "update"> },
): Promise<{ updated: number }> {
  const owner = requireActor(actor);
  const { userId } = owner;
  const parsed = AnswerSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Invalid area answer");
  const { eventId, lifeAreaId, alsoLifeAreaIds } = parsed.data;
  const event = requireOwned(owner, await deps.events.get(eventId));
  const areas = await deps.areas.list(userId);
  for (const id of [lifeAreaId, ...alsoLifeAreaIds]) {
    if (id !== null && !areas.some((a) => a.id === id && a.archivedAt === null)) {
      throw new DomainError("validation_failed", "Unknown area");
    }
  }

  await deps.events.update(userId, eventId, {
    lifeAreaId,
    alsoLifeAreaIds,
    areaGuess: null,
    areaSetByUser: true,
  });
  // The answer is saved; learning from it never turns that into a failure.
  try {
    return {
      updated:
        1 + (await learnArea(userId, { title: event.title, lifeAreaId, alsoLifeAreaIds }, deps)),
    };
  } catch (error) {
    deps.warn("area_guess.learn_failed", { code: codeOf(error) });
    return { updated: 1 };
  }
}

/**
 * The user set an event's areas (an answer, or a hand-set area in the editor): saves the title as
 * an example and re-guesses the user's other unsorted events with that title. Returns how many.
 */
export async function learnArea(
  userId: UserId,
  sorted: {
    title: string;
    lifeAreaId: LifeAreaId | null;
    alsoLifeAreaIds: readonly LifeAreaId[];
  },
  deps: GuessPassDeps,
): Promise<number> {
  const { lifeAreaId, alsoLifeAreaIds } = sorted;
  const title = normalizeTitle(sorted.title);
  // A title of only symbols, or longer than an example holds, can't be learned.
  if (title === "" || title.length > EXAMPLE_TITLE_MAX) return 0;

  let vector: number[] = [];
  try {
    vector = (await deps.embedder.embed([sorted.title]))[0] ?? [];
  } catch (error) {
    // Still an exact-title example; it just doesn't vote by meaning until answered again.
    deps.warn("area_guess.embedder_unavailable", { code: codeOf(error) });
  }
  await deps.examples.upsert(userId, { title, lifeAreaId, alsoLifeAreaIds, vector });
  return guessPages(userId, deps, { unsortedOnly: false, title });
}

/**
 * Guesses these events with their calendar's default area. Canvas items are left out: they keep
 * their calendar's area (spec §2 non-goals). An Orbit event has no default.
 */
export async function guessEvents(
  ownerId: UserId,
  events: readonly { id: EventId; title: string }[],
  deps: GuessPassDeps,
): Promise<AreaUpdate[]> {
  const origins = await deps.events.originsOf(
    ownerId,
    events.map((e) => e.id),
  );
  const sources = [...origins.values()].some((o) => o.calendarSourceId !== null)
    ? await deps.sources.list(ownerId)
    : [];
  const items = events.flatMap((e) => {
    const origin = origins.get(e.id);
    if (origin?.provider === "canvas") return [];
    const source = sources.find((s) => s.id === origin?.calendarSourceId);
    return [{ ...e, defaultLifeAreaId: source?.defaultLifeAreaId ?? null }];
  });
  const guesses = await guessForTitles(ownerId, items, deps);
  return [...guesses].map(([id, g]) => ({
    id,
    lifeAreaId: g.lifeAreaId,
    alsoLifeAreaIds: g.alsoLifeAreaIds,
    guess: g.guess,
  }));
}

/** One pass over the guessable events (optionally only one normalized title): guess and write. */
async function guessPages(
  ownerId: UserId,
  deps: GuessPassDeps,
  filter: { unsortedOnly: boolean; title: string | null },
): Promise<number> {
  let after: EventId | null = null;
  let written = 0;
  let warned = false;
  const once: GuessPassDeps = {
    ...deps,
    warn: (event, fields) => {
      if (!warned) deps.warn(event, fields);
      warned = true;
    },
  };
  for (;;) {
    const page = await deps.events.listGuessable(ownerId, {
      unsortedOnly: filter.unsortedOnly,
      after,
      limit: BATCH,
    });
    after = page.at(-1)?.id ?? after;
    // shortcut: an answer's re-guess reads every guessable title to match it normalized; a
    // normalized-title column would let the database filter, if answers get slow.
    const wanted =
      filter.title === null ? page : page.filter((e) => normalizeTitle(e.title) === filter.title);
    if (wanted.length > 0) {
      const updates = await guessEvents(ownerId, wanted, once);
      await deps.events.setAreas(ownerId, updates);
      written += updates.length;
    }
    if (page.length < BATCH) return written;
  }
}
