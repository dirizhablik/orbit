import { z } from "zod";
import type { LifeAreaId, LocalDate, PlaceId, UserId } from "@/modules/shared/domain";
import type { BasicOverride, Place, PlaceWalk, Routine, SleepOverride } from "../domain";
import type { MealName } from "../domain";

/**
 * What a log row records: a basics fix, a habit's Slipping slot, a "Track it?" answer, or an Ask
 * Orbit question (how it was read, never its text).
 */
export const SuggestionKindSchema = z.enum([
  "meal_fix",
  "snack",
  "end_late",
  "habit_slot",
  "habit_track",
  "ask",
  "routine",
]);

/** One `suggestion_log` row: no title, place or notice text, ever. */
export interface SuggestionLogRow {
  kind: z.infer<typeof SuggestionKindSchema>;
  lifeAreaId: LifeAreaId | null;
  /** 0 = Sunday, in the profile zone, like `hour` and `date`. */
  weekday: number;
  hour: number;
  date: LocalDate;
  /** An answer to a suggestion; for `ask`, whether the AI or the rules read the question. */
  outcome: "accepted" | "dismissed" | "ai" | "rules";
}

export interface BasicsRepository {
  routine: {
    /** Null when the user has never saved one (callers fall back to defaults). */
    get(userId: UserId): Promise<Routine | null>;
    save(userId: UserId, routine: Routine): Promise<void>;
  };
  overrides: {
    /** Dates in `[from, to)`. */
    list(userId: UserId, range: { from: LocalDate; to: LocalDate }): Promise<BasicOverride[]>;
    /** Insert or replace the one row for (date, meal). */
    set(userId: UserId, override: BasicOverride): Promise<void>;
    clear(userId: UserId, date: LocalDate, meal: MealName): Promise<void>;
    /** Every row the user owns (for the account export). */
    listAll(userId: UserId): Promise<BasicOverride[]>;
  };
  sleep: {
    /** Nights in `[from, to)`. */
    list(userId: UserId, range: { from: LocalDate; to: LocalDate }): Promise<SleepOverride[]>;
    /** Insert or replace the one row for the night. */
    set(userId: UserId, override: SleepOverride): Promise<void>;
    clear(userId: UserId, night: LocalDate): Promise<void>;
    /** Every row the user owns (for the account export). */
    listAll(userId: UserId): Promise<SleepOverride[]>;
  };
  dismissals: {
    list(userId: UserId, date: LocalDate): Promise<string[]>;
    /** Dismissing twice keeps the one row. */
    add(userId: UserId, noticeId: string, date: LocalDate): Promise<void>;
    listAll(userId: UserId): Promise<Array<{ noticeId: string; date: LocalDate }>>;
  };
  log: {
    add(userId: UserId, row: SuggestionLogRow): Promise<void>;
    listAll(userId: UserId): Promise<SuggestionLogRow[]>;
    /** Rows dated `since` or later. */
    listSince(userId: UserId, since: LocalDate): Promise<SuggestionLogRow[]>;
  };
}

export interface PlaceRepository {
  list(userId: UserId): Promise<Place[]>;
  /** Inserts the keys that are missing; never overwrites an existing place or its name. */
  upsertSeen(userId: UserId, rows: { key: string; name: string }[]): Promise<void>;
  rename(userId: UserId, id: PlaceId, name: string): Promise<void>;
  /** Creates or updates the one Home place (key from the name, "home" when it has none). */
  setHome(userId: UserId, input: { name: string; address: string | null }): Promise<void>;
  walks(userId: UserId): Promise<PlaceWalk[]>;
  /** Stored with the ids ordered, whichever order they are given. */
  setWalk(
    userId: UserId,
    a: PlaceId,
    b: PlaceId,
    minutes: number,
    source: PlaceWalk["source"],
  ): Promise<void>;
  /** Also marks the place as looked up. */
  setCoordinates(userId: UserId, id: PlaceId, lat: number, lng: number): Promise<void>;
  /** A lookup found nothing usable; do not try this place again. */
  markGeocoded(userId: UserId, id: PlaceId): Promise<void>;
}

export type LatLng = { lat: number; lng: number };

/** Optional map service. Only place text and Home's address ever go to it; failures are null. */
export interface MapService {
  geocode(text: string, near: LatLng | null): Promise<LatLng | null>;
  /** Whole minutes (rounded up, 1 to 180), one per pair; null when unknown. */
  walkingMinutes(pairs: Array<{ from: LatLng; to: LatLng }>): Promise<Array<number | null>>;
}
