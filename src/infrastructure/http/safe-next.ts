/** Post-login redirect target: same-origin paths only, so `next` can't become an open redirect. */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  try {
    const base = "http://orbit.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return "/";
    // Dot segments can normalize to "//host" (protocol-relative), so re-check the result.
    const path = url.pathname + url.search + url.hash;
    return path.startsWith("//") ? "/" : path;
  } catch {
    return "/";
  }
}
