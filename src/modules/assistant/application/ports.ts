import type { Instant, UserId } from "@/modules/shared/domain";
import type { AskSnapshot, ChatTurn, SavedAnswer } from "../domain";

/** One message of the conversation so far: the user's, or Orbit's answer as text. */
export type Turn = { who: "you" | "orbit"; text: string };

export interface LanguageModel {
  /** The reply as JSON-parsed data, or null on any failure. It never decides; Orbit checks it. */
  converse(input: {
    question: string;
    history: readonly Turn[];
    snapshot: AskSnapshot;
  }): Promise<unknown | null>;
}

export interface AskChatRepository {
  /** Saves one answered question; returns its id. */
  add(
    userId: UserId,
    turn: { question: string; answer: SavedAnswer; createdAt: Instant },
  ): Promise<string>;
  /** Replaces a turn's answer (the picker asked again); false when the user has no such turn. */
  update(userId: UserId, id: string, answer: SavedAnswer): Promise<boolean>;
  /** Newest first: at most `limit`, created before `before` and at or after `since` when given. */
  list(
    userId: UserId,
    opts: { limit: number; before?: Instant; since?: Instant },
  ): Promise<ChatTurn[]>;
  clear(userId: UserId): Promise<void>;
  /** Oldest first, for the account export. */
  listAll(userId: UserId): Promise<ChatTurn[]>;
}
