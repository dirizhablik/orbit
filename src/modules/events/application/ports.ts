import type { GuessPassDeps } from "@/modules/area-guess/application/ports";
import type { LifeAreaRepository } from "@/modules/life-areas/application/life-area-repository";
import type { ProfileRepository } from "@/modules/profile/application/profile-repository";
import type { EventId, Instant, LocalDate, UserId } from "@/modules/shared/domain";
import type { RestorableEvent } from "../domain";
import type { SeriesWrite } from "../domain/series-edit";
import type { NewEvent, StoredEvent } from "../domain/stored-event";

export type OwnedEvent = StoredEvent & { ownerId: UserId };

export type StoredFields = Partial<
  Pick<
    StoredEvent,
    | "title"
    | "timing"
    | "lifeAreaId"
    | "alsoLifeAreaIds"
    | "areaGuess"
    | "areaSetByUser"
    | "location"
    | "meetingLink"
    | "notes"
    | "busy"
    | "cancelled"
  >
>;

/** Every write is scoped to `ownerId`; a write that matches no row throws DomainError("not_found"). */
export interface EventEditRepository {
  newId(): EventId;
  get(id: EventId): Promise<OwnedEvent | null>;
  findException(
    ownerId: UserId,
    seriesId: EventId,
    originalStart: Instant | LocalDate,
  ): Promise<OwnedEvent | null>;
  insert(ownerId: UserId, event: NewEvent): Promise<void>;
  update(ownerId: UserId, id: EventId, fields: StoredFields): Promise<void>;
  /** Hard delete. Callers only pass one-offs and exceptions they just created. */
  remove(ownerId: UserId, id: EventId): Promise<void>;
  /** The imports row that points at the event, if any. */
  importIdOf(ownerId: UserId, eventId: EventId): Promise<string | null>;
  /** Re-inserts a deleted one-off with its id, counted as edited, and re-links `importId`. */
  restore(ownerId: UserId, event: RestorableEvent, importId: string | null): Promise<void>;
  /** Every row whose `recurringEventId` is `seriesId`. */
  seriesExceptions(ownerId: UserId, seriesId: EventId): Promise<OwnedEvent[]>;
  /** The imports row ids pointing at each event; events without one are absent. */
  importIdsOf(ownerId: UserId, eventIds: readonly EventId[]): Promise<Map<EventId, string[]>>;
  /**
   * Applies the writes in order in one transaction; any failure changes nothing. The owner is the
   * session's (auth.uid()), so `ownerId` is unused; a write on a row that isn't theirs is not_found.
   */
  applySeriesWrites(ownerId: UserId, writes: readonly SeriesWrite[]): Promise<void>;
}

export interface EditDeps {
  events: EventEditRepository;
  profiles: ProfileRepository;
  areas: LifeAreaRepository;
}

/** createEvent and updateEvent also guess the areas of events the user hasn't sorted. */
export type GuessingEditDeps = EditDeps & GuessPassDeps;
