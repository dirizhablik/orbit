import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/infrastructure/http/safe-next";

describe("safeNextPath", () => {
  it.each([
    ["/week", "/week"],
    ["/settings/privacy?x=1", "/settings/privacy?x=1"],
    [null, "/"],
    ["", "/"],
    ["//evil.com", "/"],
    ["/\\evil.com", "/"],
    ["https://evil.com", "/"],
    ["week", "/"],
    ["/\t/evil.com", "/"],
    ["/%2F%2Fevil.com", "/%2F%2Fevil.com"],
    ["/.//evil", "/"],
    ["/..//evil.com", "/"],
    ["/javascript:alert(1)", "/javascript:alert(1)"],
  ])("%j -> %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});
