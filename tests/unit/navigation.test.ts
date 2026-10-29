import { describe, expect, it } from "vitest";
import { PRIMARY_NAV, SECONDARY_NAV, isActivePath } from "@/components/layout/navigation";

describe("navigation", () => {
  it("has unique routes and labels", () => {
    const items = [...PRIMARY_NAV, ...SECONDARY_NAV];
    expect(new Set(items.map((i) => i.href)).size).toBe(items.length);
    expect(new Set(items.map((i) => i.label)).size).toBe(items.length);
  });

  it("matches nested routes but not prefixes of other words", () => {
    expect(isActivePath("/tasks", "/tasks")).toBe(true);
    expect(isActivePath("/tasks/123", "/tasks")).toBe(true);
    expect(isActivePath("/tasks-archive", "/tasks")).toBe(false);
  });

  it("matches the dashboard only at the root", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/calendar", "/")).toBe(false);
  });
});
