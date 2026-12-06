import { describe, expect, it } from "vitest";
import {
  EnvValidationError,
  findLeakedPublicSecrets,
  parseServerEnv,
  resolveAppEnv,
} from "@/infrastructure/config/env-schema";

const jwt = (payload: object) =>
  ["e30", Buffer.from(JSON.stringify(payload)).toString("base64url"), "sig"].join(".");

const integrations = {
  GOOGLE_OAUTH_CLIENT_ID: "id",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  CRON_SECRET: "c".repeat(32),
  SUPABASE_SECRET_KEY: "sb_secret_server",
};

describe("server environment", () => {
  it("runs with no configuration at all (no credentials needed locally)", () => {
    expect(parseServerEnv({})).toMatchObject({ APP_ENV: "development", LOG_LEVEL: "info" });
  });

  it("treats empty strings as unset", () => {
    expect(
      parseServerEnv({ NEXT_PUBLIC_SUPABASE_URL: "" }).NEXT_PUBLIC_SUPABASE_URL,
    ).toBeUndefined();
  });

  it("rejects an unknown environment name", () => {
    expect(() => parseServerEnv({ APP_ENV: "prod" })).toThrow(EnvValidationError);
  });

  it("requires the publishable key alongside the Supabase URL", () => {
    expect(() => parseServerEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" })).toThrow(
      /PUBLISHABLE_KEY/,
    );
  });

  it("requires Supabase URL and key in production", () => {
    expect(() => parseServerEnv({ APP_ENV: "production" })).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(() =>
      parseServerEnv({ APP_ENV: "staging", NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });

  it("requires SITE_URL in production and staging, and names it", () => {
    const supabase = {
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k",
      ...integrations,
    };
    expect(() => parseServerEnv({ APP_ENV: "production", ...supabase })).toThrow(/SITE_URL/);
    expect(() => parseServerEnv({ APP_ENV: "staging", ...supabase })).toThrow(/SITE_URL/);
    expect(
      parseServerEnv({ APP_ENV: "production", ...supabase, SITE_URL: "https://orbit.app" })
        .SITE_URL,
    ).toBe("https://orbit.app");
  });

  describe("Google OAuth, encryption key and cron secret", () => {
    const base = {
      APP_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k",
      SITE_URL: "https://orbit.app",
      ...integrations,
    };

    it("accepts a complete production configuration", () => {
      expect(parseServerEnv(base).CRON_SECRET).toBe("c".repeat(32));
    });

    it.each([
      "GOOGLE_OAUTH_CLIENT_ID",
      "GOOGLE_OAUTH_CLIENT_SECRET",
      "TOKEN_ENCRYPTION_KEY",
      "CRON_SECRET",
      "SUPABASE_SECRET_KEY",
    ])("production and staging without %s fail and name it", (name) => {
      expect(() => parseServerEnv({ ...base, [name]: undefined })).toThrow(new RegExp(name));
      expect(() => parseServerEnv({ ...base, APP_ENV: "staging", [name]: undefined })).toThrow(
        new RegExp(name),
      );
    });

    it("a CRON_SECRET shorter than 32 characters is rejected, in any environment", () => {
      expect(() => parseServerEnv({ ...base, CRON_SECRET: "c".repeat(31) })).toThrow(/CRON_SECRET/);
      expect(() => parseServerEnv({ APP_ENV: "development", CRON_SECRET: "cron" })).toThrow(
        /CRON_SECRET/,
      );
    });

    it("a 16-byte TOKEN_ENCRYPTION_KEY is rejected", () => {
      expect(() =>
        parseServerEnv({ ...base, TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }),
      ).toThrow(/TOKEN_ENCRYPTION_KEY/);
    });

    it("development without them passes", () => {
      expect(() => parseServerEnv({ APP_ENV: "development" })).not.toThrow();
    });

    it("CANVAS_FIXTURE_ORIGIN is optional and must be an http(s) URL", () => {
      expect(parseServerEnv({ APP_ENV: "test" }).CANVAS_FIXTURE_ORIGIN).toBeUndefined();
      expect(
        parseServerEnv({ APP_ENV: "test", CANVAS_FIXTURE_ORIGIN: "http://127.0.0.1:4010" })
          .CANVAS_FIXTURE_ORIGIN,
      ).toBe("http://127.0.0.1:4010");
      expect(() =>
        parseServerEnv({ APP_ENV: "test", CANVAS_FIXTURE_ORIGIN: "file:///etc/passwd" }),
      ).toThrow(/CANVAS_FIXTURE_ORIGIN/);
    });

    it("classifies the new names as secret under NEXT_PUBLIC_", () => {
      const names = ["GOOGLE_OAUTH_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY", "CRON_SECRET"].map(
        (n) => `NEXT_PUBLIC_${n}`,
      );
      expect(findLeakedPublicSecrets(Object.fromEntries(names.map((n) => [n, "x"])))).toEqual(
        [...names].sort(),
      );
    });
  });

  it("allows missing Supabase in development", () => {
    expect(() => parseServerEnv({ APP_ENV: "development" })).not.toThrow();
  });

  it("rejects the secret key under a public name", () => {
    expect(() => parseServerEnv({ NEXT_PUBLIC_SUPABASE_SECRET_KEY: "sb_secret_x" })).toThrow(
      EnvValidationError,
    );
  });

  it("refuses secrets exposed through NEXT_PUBLIC_ variables", () => {
    const source = {
      NEXT_PUBLIC_SUPABASE_SECRET_KEY: "sb_secret_x",
      NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "x",
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      SUPABASE_SECRET_KEY: "server-side is fine",
    };
    expect(findLeakedPublicSecrets(source)).toEqual([
      "NEXT_PUBLIC_SUPABASE_SECRET_KEY",
      "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
    ]);
    expect(() => parseServerEnv(source)).toThrow(EnvValidationError);
  });

  it("treats any browser-exposed *_KEY as secret unless explicitly browser-safe", () => {
    expect(findLeakedPublicSecrets({ NEXT_PUBLIC_OPENAI_API_KEY: "x" })).toEqual([
      "NEXT_PUBLIC_OPENAI_API_KEY",
    ]);
    expect(
      findLeakedPublicSecrets({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" }),
    ).toEqual([]);
  });

  it("detects secret values pasted into browser-safe names", () => {
    expect(
      findLeakedPublicSecrets({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_abc" }),
    ).toEqual(["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);
    expect(
      findLeakedPublicSecrets({ NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "service_role" }) }),
    ).toEqual(["NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
    expect(
      findLeakedPublicSecrets({ NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "anon" }) }),
    ).toEqual([]);
  });

  it("never includes variable values in validation errors", () => {
    const leaked = "sb_secret_super_sensitive_value";
    expect(() => parseServerEnv({ NEXT_PUBLIC_SUPABASE_SECRET_KEY: leaked })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(leaked) }),
    );
    const badDsn = "dsn-with-embedded-credential-9f8e7d";
    expect(() => parseServerEnv({ SENTRY_DSN: badDsn })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(badDsn) }),
    );
  });
});

describe("APP_ENV resolution (fails closed)", () => {
  it("prefers an explicit value, then Vercel's environment", () => {
    expect(resolveAppEnv({ APP_ENV: "staging", VERCEL_ENV: "preview" })).toBe("staging");
    expect(resolveAppEnv({ VERCEL_ENV: "production" })).toBe("production");
    expect(resolveAppEnv({ VERCEL_ENV: "preview" })).toBe("staging");
  });

  it("rejects a Vercel production deploy that claims to be another environment", () => {
    expect(resolveAppEnv({ APP_ENV: "development", VERCEL_ENV: "production" })).toBeUndefined();
    expect(() => parseServerEnv({ APP_ENV: "development", VERCEL_ENV: "production" })).toThrow(
      /APP_ENV/,
    );
    expect(resolveAppEnv({ APP_ENV: "production", VERCEL_ENV: "production" })).toBe("production");
  });

  it("requires https for Supabase outside development and test", () => {
    const local = {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k",
      SITE_URL: "https://orbit.app",
      ...integrations,
    };
    expect(() => parseServerEnv({ ...local, APP_ENV: "development" })).not.toThrow();
    expect(() => parseServerEnv({ ...local, APP_ENV: "staging" })).toThrow(/https/);
  });

  it("refuses to guess in a production process with no environment set", () => {
    expect(resolveAppEnv({ NODE_ENV: "production" })).toBeUndefined();
    expect(() => parseServerEnv({ NODE_ENV: "production" })).toThrow(/APP_ENV/);
  });

  it("defaults to development only outside production", () => {
    expect(resolveAppEnv({})).toBe("development");
    expect(resolveAppEnv({ NODE_ENV: "test" })).toBe("test");
  });
});
