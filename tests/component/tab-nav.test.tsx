import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TabNav } from "@/components/layout/tab-nav";

const pathname = vi.hoisted(() => ({ current: "/areas" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

describe("TabNav", () => {
  it("renders five links in order and marks the current one", () => {
    pathname.current = "/areas";
    render(<TabNav />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Today", "Week", "Areas", "Inbox", "Me"]);
    expect(screen.getByRole("link", { name: "Areas" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("marks Week for a nested path", () => {
    pathname.current = "/week/x";
    render(<TabNav />);
    expect(screen.getByRole("link", { name: "Week" })).toHaveAttribute("aria-current", "page");
  });
});
