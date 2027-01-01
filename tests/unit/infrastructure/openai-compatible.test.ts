import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createOpenAICompatibleModel, SYSTEM_PROMPT } from "@/infrastructure/ai/openai-compatible";
import { aiConfig } from "@/infrastructure/config/env-schema";
import type { AskSnapshot } from "@/modules/assistant/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";

const KEY = "test-key-not-real";
const snapshot: AskSnapshot = {
  now: {
    date: "2026-12-11" as LocalDate,
    weekday: "Friday",
    time: "14:30",
    zone: "Europe/Berlin" as TimeZoneId,
    clock: "24h",
    weekStartsOn: "monday",
  },
  window: { from: "2026-12-07" as LocalDate, to: "2026-12-25" as LocalDate },
  areas: ["Area One"],
  events: [
    {
      id: "e1",
      title: "Dentist with Priya",
      start: "2026-12-12 10:00",
      end: "2026-12-12 11:00",
      allDay: false,
      areas: ["Area One"],
      from: "orbit",
      past: false,
    },
  ],
  basics: [],
  tasks: [],
  routine: {
    up: "07:00",
    bed: "23:00",
    meals: { breakfast: "08:00", lunch: "12:30", dinner: "19:00" },
    noHeavyWorkAfter: "21:00",
  },
  habits: [],
  hours: [],
  free: [{ start: "2026-12-11 15:00", end: "2026-12-11 18:00" }],
  leftOut: { events: 0, tasks: 0 },
};
const good = { message: "Go at 3.", asks: false, proposals: [] };
const input = { question: "q", history: [], snapshot };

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
      timeoutMs: 25_000,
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
  it("converse sends the system prompt, the history as user/assistant turns, then the question with the snapshot", async () => {
    const { model, calls } = setup(reply(JSON.stringify(good)));
    const history = [
      { who: "you" as const, text: "Am I free tomorrow?" },
      { who: "orbit" as const, text: "After the dentist." },
    ];
    await model.converse({ question: "Then plan it", history, snapshot });
    const { url, init } = calls[0]!;
    expect(url).toBe("https://ai.example/v1beta/openai/chat/completions");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    // No temperature: some models (OpenAI's gpt-6-luna) refuse anything but their default.
    expect(Object.keys(body).sort()).toEqual(["messages", "model", "response_format"]);
    expect(body).toMatchObject({
      model: "model-1",
      response_format: { type: "json_object" },
    });
    expect(body.messages).toEqual([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: "Am I free tomorrow?" },
      { role: "assistant", content: "After the dentist." },
      { role: "user", content: expect.any(String) },
    ]);
    expect(JSON.parse(body.messages[3].content)).toEqual({ question: "Then plan it", snapshot });
  });

  it("a good reply returns the parsed object", async () => {
    const { model, onError } = setup(reply(JSON.stringify(good)));
    await expect(model.converse(input)).resolves.toEqual(good);
    expect(onError).not.toHaveBeenCalled();
  });

  it("invalid JSON is null with ai.invalid_reply", async () => {
    const { model, onError } = setup(reply("Sure! You could take a walk."));
    await expect(model.converse(input)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.invalid_reply");
  });

  it("a reply without choices is null with ai.invalid_reply", async () => {
    const { model, onError } = setup(new Response(JSON.stringify({ error: "x" })));
    await expect(model.converse(input)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.invalid_reply");
  });

  it("HTTP 500 is null with ai.http_500", async () => {
    const { model, onError } = setup(reply("{}", 500));
    await expect(model.converse(input)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.http_500");
  });

  it("a network failure is null with ai.network", async () => {
    const onError = vi.fn();
    const model = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 25_000, onError },
      (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    );
    await expect(model.converse(input)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.network");
  });

  it("a timeout is null with ai.timeout", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    // Like real fetch: answers after 30 s unless the signal aborts first.
    const slowFetch = (_: unknown, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(reply(JSON.stringify(good))), 30_000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(init.signal!.reason);
        });
      });
    const model = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 25_000, onError },
      slowFetch as typeof fetch,
    );
    const answer = model.converse(input);
    await vi.advanceTimersByTimeAsync(25_000);
    await expect(answer).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.timeout");
  });

  it("the deadline also covers reading the body", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    // Headers arrive at once; the body never finishes unless the signal aborts it.
    const stalledBody = (_: unknown, init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_, reject) =>
            init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
          ),
      } as Response);
    const model = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 25_000, onError },
      stalledBody as typeof fetch,
    );
    const answer = model.converse(input);
    await vi.advanceTimersByTimeAsync(25_000);
    await expect(answer).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith("ai.timeout");
  });

  it("sends the key only in the Authorization header, and refuses redirects", async () => {
    const { model, calls } = setup(reply(JSON.stringify(good)));
    await model.converse(input);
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

  it("the key, the question and the reply never appear in onError or thrown errors", async () => {
    const secrets = ["Secret reply text", "Private question", KEY];
    const thrower = (async () => {
      throw new Error(`boom ${KEY} Private question`);
    }) as typeof fetch;
    const onError = vi.fn();
    const throwing = createOpenAICompatibleModel(
      { baseUrl: "https://ai.example", apiKey: KEY, model: "m", timeoutMs: 25_000, onError },
      thrower,
    );
    const { model, onError: onError2 } = setup(
      reply("Secret reply text"),
      reply("Secret reply text", 500),
    );
    const q = { ...input, question: "Private question" };
    // Every failure resolves to null: nothing is thrown that could carry the text.
    await expect(throwing.converse(q)).resolves.toBeNull();
    await expect(model.converse(q)).resolves.toBeNull();
    await expect(model.converse(q)).resolves.toBeNull();
    const reported = JSON.stringify([...onError.mock.calls, ...onError2.mock.calls]);
    for (const text of secrets) expect(reported).not.toContain(text);
  });

  it("the system prompt offers plans and add_task", () => {
    expect(SYSTEM_PROMPT).toContain('"plans"');
    expect(SYSTEM_PROMPT).toContain("add_task");
  });

  it("the system prompt carries no user data", async () => {
    const { model, calls } = setup(reply(JSON.stringify(good)), reply(JSON.stringify(good)));
    await model.converse(input);
    await model.converse({
      question: "Something else entirely",
      history: [{ who: "you", text: "Earlier" }],
      snapshot: { ...snapshot, areas: ["Other"], events: [] },
    });
    for (const call of calls) {
      const [system] = JSON.parse(String(call.init.body)).messages;
      expect(system).toEqual({ role: "system", content: SYSTEM_PROMPT });
    }
    expect(SYSTEM_PROMPT).not.toContain("Dentist");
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
