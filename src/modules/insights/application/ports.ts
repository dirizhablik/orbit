import type { Instant, UserId } from "@/modules/shared/domain";

/** Suggestions the user said "Not now" to, for good; a key names one suggestion, never its text. */
export interface HiddenSuggestionRepository {
  list(userId: UserId): Promise<string[]>;
  /** Hiding twice keeps the one row. */
  add(userId: UserId, key: string): Promise<void>;
  /** Every row the user owns (for the account export). */
  listAll(userId: UserId): Promise<Array<{ key: string; createdAt: Instant }>>;
}
