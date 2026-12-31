import type { AskSnapshot } from "../domain";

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
