import { DomainError } from "@/modules/shared/domain";

/**
 * Structured-log redaction. Orbit's data (schedules, goals, relationships,
 * documents) is sensitive, so logs carry identifiers and metadata only.
 *
 * Two layers:
 * 1. Keys are split into words (`refreshToken` → refresh, token) and
 *    redacted wholesale when any word is credential-, content-, or
 *    identity-like. Whole words avoid false hits such as `authorId`.
 * 2. String values anywhere are scrubbed of known secret formats, so a
 *    secret under an innocent key (`detail: "Bearer …"`) is still caught.
 *
 * OAuth `code`/`state` parameters are not key-matched (`code` is also the
 * DomainError code); OAuth handlers must never log them.
 */
const SENSITIVE_WORDS = new Set([
  "pass",
  "passwd",
  "password",
  "secret",
  "token",
  "tokens",
  "auth",
  "authorization",
  "cookie",
  "cookies",
  "key",
  "apikey",
  "session",
  "credential",
  "credentials",
  "private",
  "cursor",
  "jwt",
  "bearer",
  "refresh",
  "signature",
  "dsn",
  "otp",
  "email",
  "phone",
  "account",
  "address",
  "title",
  "description",
  "note",
  "notes",
  "body",
  "content",
  "location",
  "summary",
  "attendee",
  "attendees",
  "url",
  "uri",
  "query",
]);
/** `name` alone is personal (a display name); `eventName` or `errorName` is not. */
const PERSON_NAME_WORDS = new Set(["name", "display", "full", "first", "last", "user"]);

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[\w.~+/-]+=*/gi,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, // JWT
  /\bsb_secret_\w+/g, // Supabase secret key
  /\bya29\.[\w.-]+/g, // Google OAuth access token
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

export const REDACTED = "[REDACTED]";
const MAX_DEPTH = 6;

export function isSensitiveKey(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.some((word) => SENSITIVE_WORDS.has(word))) return true;
  return words.includes("name") && words.every((word) => PERSON_NAME_WORDS.has(word));
}

export function scrubSecrets(text: string): string {
  return SECRET_VALUE_PATTERNS.reduce((out, pattern) => out.replace(pattern, REDACTED), text);
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[TRUNCATED]";
  if (typeof value === "string") return scrubSecrets(value);
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  if (value instanceof Error) {
    // Only DomainError messages are known to be free of user content; others
    // (database, provider, Zod) can echo values such as an email in a key conflict.
    const message = value instanceof DomainError ? value.message : REDACTED;
    return { ...redactRecord(value, depth), name: value.name, message };
  }
  if (value !== null && typeof value === "object") return redactRecord(value, depth);
  return value;
}

export function redactRecord(record: object, depth = 0): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(record)) {
    output[key] = isSensitiveKey(key) ? REDACTED : redact(inner, depth + 1);
  }
  return output;
}
