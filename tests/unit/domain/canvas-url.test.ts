import { describe, expect, it } from "vitest";
import { parseCanvasFeedUrl } from "@/modules/integrations/domain";
import { DomainError } from "@/modules/shared/domain";

const rejects = (input: unknown) => {
  try {
    parseCanvasFeedUrl(input);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({ code: "validation_failed", message: "canvas_not_a_feed" });
    return;
  }
  throw new Error(`accepted ${String(input)}`);
};

describe("parseCanvasFeedUrl", () => {
  it("accepts a Canvas calendar feed URL", () => {
    const url = parseCanvasFeedUrl("https://canvas.school.edu/feeds/calendars/user_abc123.ics");
    expect(url.href).toBe("https://canvas.school.edu/feeds/calendars/user_abc123.ics");
    expect(parseCanvasFeedUrl("https://canvas.school.edu:443/feeds/calendars/u.ics").port).toBe("");
  });

  it.each([
    "http://canvas.school.edu/feeds/calendars/user_abc123.ics",
    "https://10.0.0.5/feeds/calendars/user_a.ics",
    "https://0x0a.0.0.5/feeds/calendars/user_a.ics",
    "https://169.254.169.254/feeds/calendars/user_a.ics",
    "https://[::1]/feeds/calendars/user_a.ics",
    "https://canvas.school.edu:8443/feeds/calendars/user_a.ics",
    "https://canvas.school.edu/courses/1",
    "https://canvas.school.edu/feeds/calendars/../user_a.ics/x",
    "not a url",
  ])("rejects %s", (input) => rejects(input));

  it("rejects non-strings", () => {
    for (const input of [undefined, null, 42, {}, new URL("https://canvas.school.edu/")]) {
      rejects(input);
    }
  });
});
