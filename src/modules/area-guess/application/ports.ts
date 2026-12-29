import type { EventOrigin } from "@/modules/events/domain/stored-event";
import type { CalendarSourceRepository } from "@/modules/integrations/application/ports";
import type {
  LifeAreaRepository,
  PeopleRepository,
} from "@/modules/life-areas/application/life-area-repository";
import type { EventId, LifeAreaId, UserId } from "@/modules/shared/domain";
import type { AreaExample, GuessState } from "../domain";

/**
 * Turns short texts (event titles, area names) into meaning vectors. Runs inside Orbit, so titles
 * never leave the server for sorting.
 */
export interface TextEmbedder {
  /**
   * One unit-length vector per text, in input order, all the same length; `[]` for no texts.
   * Rejects with `DomainError("unavailable")` when the model can't load.
   */
  embed(texts: readonly string[]): Promise<number[][]>;
}

/** The user's sorted titles. Every call is scoped to `userId` (the cron's admin client has no RLS). */
export interface AreaExampleRepository {
  /** Newest answer first (`guessAreas` takes the first exact match). */
  list(userId: UserId): Promise<AreaExample[]>;
  /** Inserts or replaces the example for its (already normalized) title. */
  upsert(userId: UserId, example: AreaExample): Promise<void>;
  /** For the export: no vectors. */
  listAll(userId: UserId): Promise<Omit<AreaExample, "vector">[]>;
}

/** An event's areas as Orbit guessed them (`guess`), or null for a value the user gave. */
export type AreaUpdate = {
  id: EventId;
  lifeAreaId: LifeAreaId | null;
  alsoLifeAreaIds: readonly LifeAreaId[];
  guess: GuessState | null;
};

/** The events Orbit may sort: the area isn't the user's and the event isn't a task's block. */
export interface GuessEventRepository {
  /** By id, after `after`; with `unsortedOnly`, only those without a stored guess. */
  listGuessable(
    ownerId: UserId,
    page: { unsortedOnly: boolean; after: EventId | null; limit: number },
  ): Promise<{ id: EventId; title: string }[]>;
  /** Where each imported event came from; Orbit's own events are absent. */
  originsOf(ownerId: UserId, ids: readonly EventId[]): Promise<Map<EventId, EventOrigin>>;
  /** Writes only rows whose area the user hasn't set; an area-only change isn't an edit. */
  setAreas(ownerId: UserId, updates: readonly AreaUpdate[]): Promise<void>;
}

export interface GuessDeps {
  embedder: TextEmbedder;
  examples: AreaExampleRepository;
  areas: LifeAreaRepository;
  people: PeopleRepository;
  /** Told an event name and an error code, never a title. */
  warn: (event: string, fields: { code: string }) => void;
}

/** Guessing stored events: their import origins and calendars give each its default area. */
export type GuessPassDeps = GuessDeps & {
  events: GuessEventRepository;
  sources: Pick<CalendarSourceRepository, "list">;
};
