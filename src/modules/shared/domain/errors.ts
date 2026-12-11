/**
 * Explicit, typed domain errors. Application code maps these to HTTP or UI
 * responses; they intentionally carry no user content so they are safe to log.
 */
export type DomainErrorCode =
  | "invalid_transition"
  | "validation_failed"
  | "not_found"
  | "unauthenticated"
  | "forbidden"
  | "conflict"
  | "storage_failed"
  | "unavailable"
  | "internal";

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}
