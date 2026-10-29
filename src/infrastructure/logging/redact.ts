/**
 * Structured-log redaction. Orbit's data (schedules, goals, relationships,
 * documents) is sensitive, so logs carry identifiers and metadata only.
 * Keys are matched case-insensitively against both credential-like and
 * user-content-like names; matching values are replaced wholesale.
 */
const REDACTED_KEY_PATTERN =
  /pass(word)?|secret|token|auth|cookie|key|session|credential|private|cursor|email|phone|account|name|title|description|notes?|body|content|location|summary|attendees?|url|query|address/i;

export const REDACTED = "[REDACTED]";
const MAX_DEPTH = 6;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[TRUNCATED]";
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  if (value instanceof Error) {
    // Only DomainError messages are known to be free of user content; others
    // (database, provider, Zod) can echo values such as an email in a key conflict.
    const message = value.name === "DomainError" ? value.message : REDACTED;
    return { ...redactRecord(value, depth), name: value.name, message };
  }
  if (typeof value === "bigint") return value.toString();
  if (value !== null && typeof value === "object") return redactRecord(value, depth);
  return value;
}

export function redactRecord(record: object, depth = 0): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(record)) {
    output[key] = REDACTED_KEY_PATTERN.test(key) ? REDACTED : redact(inner, depth + 1);
  }
  return output;
}
