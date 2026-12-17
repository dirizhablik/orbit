import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";
import type { AssistantRequest } from "../domain";

/** Everything besides the question that may go to an AI model. Nothing else from the user's data. */
export interface LanguageModelContext {
  today: LocalDate;
  /** In the profile zone, e.g. "Friday". */
  weekday: string;
  /** Wall time in the profile zone, "HH:MM". */
  time: string;
  zone: TimeZoneId;
  areaNames: readonly string[];
}

/** Reads a question the rules couldn't into a request; null on any failure. It never decides. */
export interface LanguageModel {
  parseRequest(question: string, context: LanguageModelContext): Promise<AssistantRequest | null>;
}
