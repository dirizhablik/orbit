import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createOpenAICompatibleModel } from "@/infrastructure/ai/openai-compatible";
import { aiConfig } from "@/infrastructure/config/env-schema";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";

const KEY = "test-key-not-real";
const context = {
  today: "2026-12-11" as LocalDate,
  weekday: "Friday",
  time: "14:30",
  zone: "Europe/Berlin" as TimeZoneId,
  areaNames: ["Area One", "Area Two"],
};
const valid = {
  intent: "free_time",
  when: { day: "2026-12-11", minute: 900 },
  mood: "low",
  activity: null,
  timesPerWeek: null,
  minutes: 60,
  eventRef: null,
};

const reply = (content: string, status = 200) =>
  new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }), {
    status,
  });

function setup(...responses: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next;
  });
  const onError = vi.fn();
  const model = createOpenAICompatibleModel(
    {
      baseUrl: "https://ai.example/v1beta/openai/",
      apiKey: KEY,
      model: "model-1",
      timeoutMs: 6_000,
      onError,
    },
    fetchImpl as typeof fetch,
  );
  return { model, calls, onError };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("OpenAI-compatible language model", () => {
  it("turns a valid reply into a request", async () => {
    const { model, calls, onError } = setup(reply(JSON.stringify(valid)));
    await expect(model.parseRequest("q", context)).resolves.toEqual(valid);
    expect(calls[0]!.url).toBe("https://ai.example/v1beta/openai/chat/completions");
    expect(calls[0]!.init.method).toBe("POST");
    expect(onError).not.toHaveBeenCalled();
  });

  it("fills fields the model left out with null", async () => {
    const { model } = setup(
      reply(JSON.stringify({ intent: "plan_day", when: { day: "2026-12-12" } })),
    );
    await expect(model.parseRequest("q", context)).resolves.toEqual({
      intent: "plan_day",
      when: { day: "2026-12-12", minute: null },
      mood: null,
      activity: null,
      timesPerWeek: null,
      minutes: null,
      eventRef: null,
    });
  });

  it.each([
    ["prose", "Sure! You could take a walk."],
    ["wrong-shape JSON", JSON.stringify({ answer: "walk" })],
    ["an unknown intent", JSON.stringify({ ...valid, intent: "book_flight" })],
    ["an unknown extra field", JSON.stringify({ ...valid, confidence: 0.9 })],
    ["a JSON array", JSON.stringify([valid])],
    [
      "a past day outside the week recap",
      JSON.stringify({ ...valid, when: { day: "2026-12-10", minute: null } }),
    ],
  ])("returns null for %s", async (_, content) => {
    const { model, onError } = setup(reply(content));
    await expect(model.parseRequest("q", context)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.invalid_reply");
  });

  it("returns null for a reply without choices", async () => {
    const { model, onError } = setup(new Response(JSON.stringify({ error: "x" })));
    await expect(model.parseRequest("q", context)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.invalid_reply");
  });

  it("returns null on an HTTP error, reporting only the status", async () => {
    const { model, onError } = setup(reply("{}", 500));
    await expect(model.parseRequest("q", context)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.http_500");
  });

  it("returns null on a network failure", async () => {
    const onError = vi.fn();
    const model = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 6_000, onError },
      (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    );
    await expect(model.parseRequest("q", context)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.network");
  });

  it("gives up after the timeout when the reply would take 7 s", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    // Like real fetch: answers after 7 s unless the signal aborts first.
    const slowFetch = (_: unknown, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(reply(JSON.stringify(valid))), 7_000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(init.signal!.reason);
        });
      });
    const model = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 6_000, onError },
      slowFetch as typeof fetch,
    );
    const answer = model.parseRequest("q", context);
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(answer).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.timeout");
  });

  it("sends only the question, date, weekday, time, zone and area names", async () => {
    const { model, calls } = setup(reply(JSON.stringify(valid)), reply(JSON.stringify(valid)));
    // A caller that leaks extra data into the context (a seeded event's title, a person's name)
    // must still send only the allowed fields: the adapter picks them, it doesn't spread.
    const seededTitle = "Dentist with Priya";
    const personName = "Priya";
    const leaky = { ...context, events: [{ title: seededTitle }], people: [personName] };

    await model.parseRequest("What should I do tonight?", leaky);
    await model.parseRequest("Plan my day", {
      ...context,
      today: "2027-03-28" as LocalDate,
      weekday: "Sunday",
      time: "09:05",
      zone: "America/New_York" as TimeZoneId,
      areaNames: [],
    });

    const [first, second] = calls.map((c) => JSON.parse(String(c.init.body)));
    expect(Object.keys(first).sort()).toEqual([
      "messages",
      "model",
      "response_format",
      "temperature",
    ]);
    expect(first).toMatchObject({
      model: "model-1",
      temperature: 0,
      response_format: { type: "json_object" },
    });
    expect(first.messages).toHaveLength(2);
    expect(first.messages[0].role).toBe("system");
    // The system prompt is fixed text: nothing of the user's reaches it.
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(first.messages[1]).toEqual({
      role: "user",
      content: JSON.stringify({
        question: "What should I do tonight?",
        today: "2026-12-11",
        weekday: "Friday",
        time: "14:30",
        zone: "Europe/Berlin",
        areaNames: ["Area One", "Area Two"],
      }),
    });
    for (const call of calls) {
      const body = String(call.init.body);
      expect(body).not.toContain(seededTitle);
      expect(body).not.toContain(personName);
      expect(body).not.toContain(KEY);
    }
  });

  it("sends the key only in the Authorization header", async () => {
    const { model, calls } = setup(reply(JSON.stringify(valid)));
    await model.parseRequest("q", context);
    const { url, init } = calls[0]!;
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    const others = [...headers].filter(([name]) => name !== "authorization");
    expect(JSON.stringify(others)).not.toContain(KEY);
    expect(url).not.toContain(KEY);
    expect(String(init.body)).not.toContain(KEY);
    // A redirect could carry the header elsewhere, so redirects fail instead of being followed.
    expect(init.redirect).toBe("error");
  });

  it("reports codes only: never the question, the reply or the key", async () => {
    const { model, onError } = setup(reply("Secret reply text"));
    await model.parseRequest("Private question", context);
    const reported = JSON.stringify(onError.mock.calls);
    for (const text of ["Secret reply text", "Private question", KEY]) {
      expect(reported).not.toContain(text);
    }
  });
});

describe("aiConfig", () => {
  const full = {
    AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    AI_API_KEY: KEY,
    AI_MODEL: "model-1",
  };

  it("is null unless base URL, key and model are all set", () => {
    expect(aiConfig({})).toBeNull();
    expect(aiConfig({ ...full, AI_MODEL: undefined })).toBeNull();
    expect(aiConfig({ ...full, AI_API_KEY: undefined })).toBeNull();
    expect(aiConfig({ ...full, AI_BASE_URL: undefined })).toBeNull();
  });

  it("names the provider by its host when no name is set", () => {
    expect(aiConfig(full)).toEqual({
      baseUrl: full.AI_BASE_URL,
      apiKey: KEY,
      model: "model-1",
      providerName: "generativelanguage.googleapis.com",
      noTraining: false,
    });
    expect(aiConfig({ ...full, AI_PROVIDER_NAME: "Google Gemini" })?.providerName).toBe(
      "Google Gemini",
    );
  });

  it("refuses plain http (the key would travel in the clear) unless the host is this machine", () => {
    expect(aiConfig({ ...full, AI_BASE_URL: "http://ai.example/v1" })).toBeNull();
    for (const local of [
      "http://localhost:11434/v1",
      "http://127.0.0.1:11434/v1",
      "http://[::1]:11434/v1",
    ]) {
      expect(aiConfig({ ...full, AI_BASE_URL: local })?.baseUrl).toBe(local);
    }
  });

  it('counts "no training" only when it is exactly "true"', () => {
    expect(aiConfig({ ...full, AI_NO_TRAINING: "true" })?.noTraining).toBe(true);
    for (const value of ["TRUE", "1", "yes", "false"]) {
      expect(aiConfig({ ...full, AI_NO_TRAINING: value })?.noTraining).toBe(false);
    }
  });
});
