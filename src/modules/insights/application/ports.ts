import type { Instant, UserId } from "@/modules/shared/domain";

/**
 * Suggestions hidden for good, by "Track it" or "Not now". A key holds the normalized title:
 * personal content, never log it.
 */
export interface HiddenSuggestionRepository {
  list(userId: UserId): Promise<string[]>;
  /** Hiding twice keeps the one row. */
  add(userId: UserId, key: string): Promise<void>;
  /** Every row the user owns (for the account export). */
  listAll(userId: UserId): Promise<Array<{ key: string; createdAt: Instant }>>;
}
