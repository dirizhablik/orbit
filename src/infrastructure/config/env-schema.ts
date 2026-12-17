import { z } from "zod";

/**
 * Environment contract. Pure (no `server-only`) so it can be unit tested; the
 * runtime entry point is ./server-env.ts. Supabase variables are required in
 * `staging` and `production`; locally and in CI everything is optional.
 */
export const AppEnvironmentSchema = z.enum(["development", "test", "staging", "production"]);
export type AppEnvironment = z.infer<typeof AppEnvironmentSchema>;

export const LogLevelSchema = z.enum(["debug", "info", "warn", "error"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

export const ServerEnvSchema = z
  .object({
    /** Resolved by `resolveAppEnv` before parsing; see below. */
    APP_ENV: AppEnvironmentSchema,
    LOG_LEVEL: LogLevelSchema.default("info"),
    NEXT_PUBLIC_SUPABASE_URL: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalString,
    /** Elevated key. Server-only, used by narrowly scoped admin paths. Never NEXT_PUBLIC_. */
    SUPABASE_SECRET_KEY: optionalString,
    /** Public origin of this deployment (no trailing slash). Magic-link redirects are built from it, never from request headers. */
    SITE_URL: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
    GOOGLE_OAUTH_CLIENT_ID: optionalString,
    GOOGLE_OAUTH_CLIENT_SECRET: optionalString,
    /** Base64 of exactly 32 bytes (AES-256-GCM key for stored provider tokens). */
    TOKEN_ENCRYPTION_KEY: optionalString.refine(
      (value) => value === undefined || Buffer.from(value, "base64").length === 32,
      "must be base64 of exactly 32 bytes",
    ),
    /** Shared secret the scheduled sync endpoint checks; long enough not to be guessed. */
    CRON_SECRET: optionalString.pipe(z.string().min(32).optional()),
    /** E2E only: origin serving the Canvas fixture feed for `canvas.test`. Honoured only when APP_ENV is test. */
    CANVAS_FIXTURE_ORIGIN: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
    /** Optional. Server-only. With Home set, Orbit looks up real walking times (openrouteservice.org). */
    OPENROUTESERVICE_API_KEY: optionalString,
    /** Optional, server-only. Ask Orbit's AI is available only when base URL, key and model are all set. */
    AI_BASE_URL: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
    AI_API_KEY: optionalString,
    AI_MODEL: optionalString,
    /** Shown to the user in Settings, e.g. "Google Gemini". */
    AI_PROVIDER_NAME: optionalString,
    /** "true" only when the provider account doesn't train on the text. */
    AI_NO_TRAINING: optionalString,
    SENTRY_DSN: optionalString.pipe(z.url().optional()),
    /** Injected by Vercel; surfaced (shortened) by the health check. */
    VERCEL_GIT_COMMIT_SHA: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== "staging" && env.APP_ENV !== "production") return;
    for (const name of [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY", // every Connect and sync reads secrets through the admin client
      "SITE_URL",
      "GOOGLE_OAUTH_CLIENT_ID",
      "GOOGLE_OAUTH_CLIENT_SECRET",
      "TOKEN_ENCRYPTION_KEY",
      "CRON_SECRET",
    ] as const) {
      if (env[name] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: `${name} is required in ${env.APP_ENV}`,
        });
      }
    }
  });
export type ServerEnv = z.infer<typeof ServerEnvSchema>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The AI connection, or null when it isn't set up. Without a name, the provider is its host. */
export function aiConfig(
  env: Partial<
    Pick<
      ServerEnv,
      "AI_BASE_URL" | "AI_API_KEY" | "AI_MODEL" | "AI_PROVIDER_NAME" | "AI_NO_TRAINING"
    >
  >,
): {
  baseUrl: string;
  apiKey: string;
  model: string;
  providerName: string;
  noTraining: boolean;
} | null {
  const { AI_BASE_URL: baseUrl, AI_API_KEY: apiKey, AI_MODEL: model } = env;
  if (!baseUrl || !apiKey || !model) return null;
  const url = new URL(baseUrl);
  // The key rides in the Authorization header: plain http only to this machine (Ollama and the like).
  if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) return null;
  return {
    baseUrl,
    apiKey,
    model,
    providerName: env.AI_PROVIDER_NAME ?? url.host,
    noTraining: env.AI_NO_TRAINING === "true",
  };
}

/**
 * Next.js inlines every `NEXT_PUBLIC_*` variable into client bundles, so a
 * secret there is a leak. Names are checked against a deny pattern (any
 * `*_KEY` is secret unless explicitly browser-safe) and values against known
 * secret formats, so a secret pasted into an allowed name is caught too.
 */
const SECRET_WORDS = /SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|TOKEN|REFRESH|CREDENTIAL/i;
const isSecretName = (name: string) => SECRET_WORDS.test(name) || /_KEY$/i.test(name);
const BROWSER_SAFE_NAMES = new Set([
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
]);

function looksLikeSecretValue(value: string): boolean {
  if (/^sb_secret_/.test(value)) return true;
  if (/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) return true;
  // Legacy Supabase keys are JWTs; the service role is identified by its claim.
  const parts = value.split(".");
  if (parts.length === 3 && parts[1]) {
    try {
      const payload: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      return (
        typeof payload === "object" &&
        payload !== null &&
        "role" in payload &&
        payload.role === "service_role"
      );
    } catch {
      return false;
    }
  }
  return false;
}

export function findLeakedPublicSecrets(source: Record<string, string | undefined>): string[] {
  return Object.entries(source)
    .filter(([name, value]) => {
      if (!name.startsWith("NEXT_PUBLIC_")) return false;
      const secretName = isSecretName(name) && !BROWSER_SAFE_NAMES.has(name);
      return secretName || (value !== undefined && looksLikeSecretValue(value));
    })
    .map(([name]) => name)
    .sort();
}

/**
 * `APP_ENV` fails closed: when unset it is derived from Vercel's `VERCEL_ENV`,
 * and a production Node process with no way to tell is rejected rather than
 * silently treated as development.
 */
export function resolveAppEnv(source: Record<string, string | undefined>): string | undefined {
  const explicit = source.APP_ENV?.trim();
  // A Vercel production deploy is production, whatever a copied .env file says.
  if (source.VERCEL_ENV === "production" && explicit && explicit !== "production") {
    return undefined;
  }
  if (explicit) return explicit;
  if (source.VERCEL_ENV === "production") return "production";
  if (source.VERCEL_ENV === "preview") return "staging";
  if (source.VERCEL_ENV === "development") return "development";
  if (source.NODE_ENV === "test") return "test";
  if (source.NODE_ENV === "production") return undefined;
  return "development";
}

export class EnvValidationError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Invalid environment configuration:\n- ${issues.join("\n- ")}`);
    this.name = "EnvValidationError";
  }
}

/** Throws if any browser-exposed variable looks secret. Run at build time by next.config.ts. */
export function assertNoPublicSecrets(source: Record<string, string | undefined>): void {
  const leaked = findLeakedPublicSecrets(source);
  if (leaked.length > 0) {
    throw new EnvValidationError(
      leaked.map((name) => `${name} looks secret but is browser-exposed (NEXT_PUBLIC_)`),
    );
  }
}

/** Parses and validates the environment. Error messages name variables, never values. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  assertNoPublicSecrets(source);

  const result = ServerEnvSchema.safeParse({ ...source, APP_ENV: resolveAppEnv(source) });
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }

  const env = result.data;
  const isLocal = env.APP_ENV === "development" || env.APP_ENV === "test";
  if (!isLocal && env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http:")) {
    throw new EnvValidationError([
      "NEXT_PUBLIC_SUPABASE_URL must use https outside development and test",
    ]);
  }
  if (
    env.NEXT_PUBLIC_SUPABASE_URL !== undefined &&
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY === undefined
  ) {
    throw new EnvValidationError([
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required when NEXT_PUBLIC_SUPABASE_URL is set",
    ]);
  }
  return env;
}
