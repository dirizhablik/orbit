import type { PlaceId, UserId } from "@/modules/shared/domain";
import type { BasicOverride, Place, PlaceWalk, Routine } from "../domain";
import type { LocalDate } from "@/modules/shared/domain";
import type { MealName } from "../domain";

/** Later stage-5 tasks add `dismissals` and `log` here. */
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
  setCoordinates(userId: UserId, id: PlaceId, lat: number, lng: number): Promise<void>;
}
