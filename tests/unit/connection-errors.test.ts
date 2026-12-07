import { describe, expect, it } from "vitest";
import { connectionErrorMessage } from "@/components/settings/connection-errors";

const FALLBACK = "Something went wrong syncing. Orbit will try again.";

describe("connectionErrorMessage", () => {
  it.each([
    ["google_reauth", "Google stopped Orbit's access. Reconnect Google Calendar."],
    ["google_rate_limited", "Google asked Orbit to slow down. It will try again soon."],
    ["google_unavailable", "Couldn't reach Google. Orbit will try again."],
    ["google_state", "Google sign-in didn't finish. Try connecting again."],
    ["google_denied", "Google sign-in didn't finish. Try connecting again."],
    [
      "google_scope_missing",
      "Orbit needs both calendar permissions. Tick both boxes on Google's screen.",
    ],
    [
      "canvas_not_a_feed",
      "That isn't a Canvas Calendar Feed link. In Canvas, open Calendar, then Calendar Feed, and copy the link.",
    ],
    ["canvas_unreachable", "Couldn't reach Canvas. Check the link and try again."],
    ["canvas_blocked_address", "Orbit can't use that link."],
    ["google_not_configured", "Google Calendar isn't set up on this server yet."],
    ["integrations_not_configured", "Connections aren't set up on this server yet."],
    ["connect_failed", "Couldn't finish connecting. Try again."],
  ])("maps %s to its copy", (code, message) => {
    expect(connectionErrorMessage(code)).toBe(message);
  });

  it("maps an unknown code to the fallback", () => {
    expect(connectionErrorMessage("sync_failed")).toBe(FALLBACK);
    expect(connectionErrorMessage("<script>alert(1)</script>")).toBe(FALLBACK);
  });

  it("ignores inherited object keys", () => {
    expect(connectionErrorMessage("constructor")).toBe(FALLBACK);
    expect(connectionErrorMessage("__proto__")).toBe(FALLBACK);
  });
});
