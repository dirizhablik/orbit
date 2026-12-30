import "server-only";
import type { LanguageModel } from "@/modules/assistant/application/ports";

export type AiErrorCode = `ai.http_${number}` | "ai.timeout" | "ai.network" | "ai.invalid_reply";

/**
 * Any OpenAI-compatible chat completions API over plain fetch. Every failure is null and one
 * `onError` code; the question, the reply and the key are never thrown, logged or reported.
 */
export function createOpenAICompatibleModel(
  _config: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    onError?: (code: AiErrorCode) => void;
  },
  _fetchImpl: typeof fetch = fetch,
): LanguageModel {
  return {
    // Task 4 (stage 7c) implements the call; until then every question falls back to the rules.
    async converse() {
      return null;
    },
  };
}
