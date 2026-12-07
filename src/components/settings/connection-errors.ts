const GOOGLE_SIGN_IN = "Google sign-in didn't finish. Try connecting again.";

const MESSAGES: Record<string, string> = {
  google_reauth: "Google stopped Orbit's access. Reconnect Google Calendar.",
  google_rate_limited: "Google asked Orbit to slow down. It will try again soon.",
  google_unavailable: "Couldn't reach Google. Orbit will try again.",
  google_state: GOOGLE_SIGN_IN,
  google_denied: GOOGLE_SIGN_IN,
  google_scope_missing:
    "Orbit needs both calendar permissions. Tick both boxes on Google's screen.",
  google_not_configured: "Google Calendar isn't set up on this server yet.",
  integrations_not_configured: "Connections aren't set up on this server yet.",
  connect_failed: "Couldn't finish connecting. Try again.",
  canvas_not_a_feed:
    "That isn't a Canvas Calendar Feed link. In Canvas, open Calendar, then Calendar Feed, and copy the link.",
  canvas_unreachable: "Couldn't reach Canvas. Check the link and try again.",
  canvas_blocked_address: "Orbit can't use that link.",
};

/** User-facing copy for an error code. The code may come from the URL, so it is never shown. */
export function connectionErrorMessage(code: string): string {
  // hasOwn: "constructor" or "__proto__" from the query string must not hit Object.prototype.
  return Object.hasOwn(MESSAGES, code)
    ? MESSAGES[code]!
    : "Something went wrong syncing. Orbit will try again.";
}
