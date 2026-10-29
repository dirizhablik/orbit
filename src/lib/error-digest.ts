/**
 * The opaque `digest` Next.js attaches to server errors. Error pages show
 * only this reference (never the message) so users can report it and
 * engineers can find the matching server log.
 */
export function errorDigest(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "digest" in error) {
    return typeof error.digest === "string" ? error.digest : null;
  }
  return null;
}
