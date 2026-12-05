/** Post-login redirect target: same-origin paths only, so `next` can't become an open redirect. */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  try {
    const base = "http://orbit.invalid";
    const url = new URL(next, base);
    return url.origin === base ? next : "/";
  } catch {
    return "/";
  }
}
