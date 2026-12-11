import "server-only";
import { z } from "zod";
import type { LanguageModel } from "@/modules/assistant/application/ports";
import { AssistantRequestSchema, whenIsAllowed } from "@/modules/assistant/domain";

export type AiErrorCode = `ai.http_${number}` | "ai.timeout" | "ai.network" | "ai.invalid_reply";

/** Fixed text: no user data ever goes here (the user message carries all of it). */
const SYSTEM_PROMPT = `You read one question a person asks their planning app and turn it into JSON.
The user message is JSON: question, today (YYYY-MM-DD), weekday, time (HH:MM), zone (IANA) and areaNames (their life areas).
Reply with one JSON object and nothing else, with exactly these keys:
- "intent": one of
  "free_time" (what to do with free time),
  "should_i" (whether to go to or skip something on their calendar),
  "fit_new" (whether and when they could start something new),
  "plan_day" (plan a day's open tasks into its free time),
  "week_recap" (how their week is going).
- "when": null, or {"day": "YYYY-MM-DD" or null, "minute": minutes after midnight in their zone (0-1440) or null}. Resolve words like "tomorrow" or "tonight" from today and time. Only "week_recap" may use a day before today.
- "mood": for "free_time" one of "any", "focus", "low", "social"; otherwise null.
- "activity": for "fit_new" the new activity in their words (1-100 characters); otherwise null.
- "timesPerWeek": for "fit_new" an integer 1-14 if they said how often; otherwise null.
- "minutes": an integer 5-1440 if they said how long; otherwise null.
- "eventRef": for "should_i" their words naming the event (1-100 characters); otherwise null.
Use null for anything the question doesn't say.`;

const ReplySchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});
const StrictRequestSchema = AssistantRequestSchema.strict();
const NULLS = Object.fromEntries(Object.keys(AssistantRequestSchema.shape).map((k) => [k, null]));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Models often leave optional fields out; a left-out field means null, not a broken reply. */
function withNulls(reply: Record<string, unknown>): Record<string, unknown> {
  const filled = { ...NULLS, ...reply };
  if (isRecord(filled.when)) filled.when = { day: null, minute: null, ...filled.when };
  return filled;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Any OpenAI-compatible chat completions API over plain fetch. Every failure is null and one
 * `onError` code; the question, the reply and the key are never thrown, logged or reported.
 */
export function createOpenAICompatibleModel(
  config: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    onError?: (code: AiErrorCode) => void;
  },
  fetchImpl: typeof fetch = fetch,
): LanguageModel {
  const url = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const fail = (code: AiErrorCode) => {
    config.onError?.(code);
    return null;
  };

  return {
    async parseRequest(question, context) {
      const { today, weekday, time, zone, areaNames } = context;
      // A global timer (not AbortSignal.timeout) so the deadline also covers reading the body.
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, config.timeoutMs);

      let body: unknown;
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: config.model,
            temperature: 0,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              {
                role: "user",
                content: JSON.stringify({ question, today, weekday, time, zone, areaNames }),
              },
            ],
          }),
          signal: controller.signal,
          // A redirect could carry the Authorization header somewhere else.
          redirect: "error",
        });
        if (!res.ok) {
          void res.body?.cancel();
          return fail(`ai.http_${res.status}`);
        }
        body = parseJson(await res.text());
      } catch {
        return fail(timedOut ? "ai.timeout" : "ai.network");
      } finally {
        clearTimeout(timer);
      }

      const reply = ReplySchema.safeParse(body);
      const content = reply.success ? parseJson(reply.data.choices[0]!.message.content) : undefined;
      const request = isRecord(content) ? StrictRequestSchema.safeParse(withNulls(content)) : null;
      if (!request?.success || !whenIsAllowed(request.data, today)) {
        return fail("ai.invalid_reply");
      }
      return request.data;
    },
  };
}
