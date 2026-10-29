import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/infrastructure/logging/logger";
import { DomainError } from "@/modules/shared/domain";
import { REDACTED, isSensitiveKey, redact, scrubSecrets } from "@/infrastructure/logging/redact";

function capture(level: "debug" | "info" | "warn" | "error" = "info") {
  const lines: string[] = [];
  const logger = createLogger({
    level,
    sink: (line) => lines.push(line),
    now: () => new Date("2026-01-05T09:00:00Z"),
  });
  return {
    logger,
    entries: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe("redact", () => {
  it("removes credentials and private user content at any depth", () => {
    const output = redact({
      userId: "u_1",
      authorization: "Bearer abc",
      event: { id: "e_1", title: "Therapy appointment", attendees: ["a@b.c"], location: "Clinic" },
      tokens: [{ refresh_token: "r" }],
      connection: { accountLabel: "alice@example.com", syncCursor: "c", privateKey: "k" },
      redirect: { url: "https://app.test/cb?code=abc" },
    });
    expect(output).toEqual({
      userId: "u_1",
      authorization: REDACTED,
      event: { id: "e_1", title: REDACTED, attendees: REDACTED, location: REDACTED },
      tokens: REDACTED,
      connection: { accountLabel: REDACTED, syncCursor: REDACTED, privateKey: REDACTED },
      redirect: { url: REDACTED },
    });
  });

  it("truncates very deep structures instead of recursing forever", () => {
    type Nested = { child?: Nested };
    const root: Nested = {};
    let node = root;
    for (let i = 0; i < 20; i++) node = node.child = {};
    expect(JSON.stringify(redact(root))).toContain("[TRUNCATED]");
  });
});

describe("sensitive key matching", () => {
  it.each([
    "refreshToken",
    "refresh_token",
    "apiKey",
    "privateKey",
    "accountLabel",
    "syncCursor",
    "requestUrl",
    "name",
    "displayName",
    "dsn",
  ])("redacts %s", (key) => expect(isSensitiveKey(key)).toBe(true));

  it.each([
    "authorId",
    "eventName",
    "errorName",
    "taskId",
    "userId",
    "code",
    "durationMs",
    "status",
  ])("keeps %s", (key) => expect(isSensitiveKey(key)).toBe(false));
});

describe("secret value scrubbing", () => {
  it("removes known secret formats from strings under innocent keys", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl";
    const output = redact({
      detail: "upstream said: Bearer abc.def-123 was rejected",
      raw: `token=${jwt}`,
      hint: "key sb_secret_AbC123 leaked; google ya29.a0AfB_byC",
    });
    expect(JSON.stringify(output)).not.toMatch(/abc\.def|eyJ|sb_secret_|ya29\./);
    expect(scrubSecrets("nothing secret here")).toBe("nothing secret here");
  });
});

describe("createLogger", () => {
  it("emits structured JSON lines with redacted fields", () => {
    const { logger, entries } = capture();
    logger.info("task.created", { taskId: "t_1", notes: "private" });
    expect(entries()).toEqual([
      {
        time: "2026-01-05T09:00:00.000Z",
        level: "info",
        event: "task.created",
        taskId: "t_1",
        notes: REDACTED,
      },
    ]);
  });

  it("filters below the configured level", () => {
    const { logger, entries } = capture("warn");
    logger.info("ignored");
    logger.error("kept");
    expect(entries().map((e) => e.event)).toEqual(["kept"]);
  });

  it("carries child context and redacts messages of non-domain errors", () => {
    const { logger, entries } = capture();
    const dbError = new Error("Key (email)=(alice@example.com) already exists");
    logger.child({ requestId: "r_1" }).error("sync.failed", {
      error: dbError,
      cause: new DomainError("conflict", "Task already exists"),
    });
    expect(entries()[0]).toMatchObject({
      requestId: "r_1",
      error: { name: "Error", message: REDACTED },
      cause: { name: "DomainError", message: "Task already exists", code: "conflict" },
    });
    expect(JSON.stringify(entries())).not.toContain("alice@example.com");
  });

  it("does not let caller fields overwrite reserved keys", () => {
    const { logger, entries } = capture();
    logger.info("real.event", { event: "spoofed", level: "debug", time: "yesterday" });
    expect(entries()[0]).toMatchObject({
      event: "real.event",
      level: "info",
      time: "2026-01-05T09:00:00.000Z",
    });
  });

  it("survives values JSON cannot serialize", () => {
    const { logger, entries } = capture();
    const hostile = {
      toJSON: () => {
        throw new Error("boom");
      },
    };
    expect(() =>
      logger.info("odd.values", { count: 10n, at: new Date("2026-01-05T09:00:00Z") }),
    ).not.toThrow();
    expect(() => logger.info("hostile", { hostile })).not.toThrow();
    expect(entries()[0]).toMatchObject({ count: "10", at: "2026-01-05T09:00:00.000Z" });
    expect(entries()[1]).toMatchObject({ event: "hostile", logError: "unserializable_fields" });
  });
});

describe("default console sink", () => {
  it("routes each level to the matching console method", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logger = createLogger({ level: "debug" });
    logger.debug("a");
    logger.info("b");
    logger.warn("c");
    logger.error("d");
    expect(log).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });
});
