import { describe, expect, it } from "vitest";
import { PRIMARY_NAV, isActivePath } from "@/components/layout/navigation";

describe("navigation", () => {
  it("lists the five tabs in order with unique routes", () => {
    expect(PRIMARY_NAV.map((i) => [i.label, i.href])).toEqual([
      ["Today", "/"],
      ["Week", "/week"],
      ["Areas", "/areas"],
      ["Inbox", "/inbox"],
      ["Me", "/me"],
    ]);
  });

  it("matches nested routes but not prefixes of other words", () => {
    expect(isActivePath("/week", "/week")).toBe(true);
    expect(isActivePath("/week/2026-12-07", "/week")).toBe(true);
    expect(isActivePath("/week-archive", "/week")).toBe(false);
  });

  it("matches Today only at the root", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/week", "/")).toBe(false);
  });
});
