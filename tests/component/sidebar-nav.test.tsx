import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarNav } from "@/components/layout/sidebar-nav";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

describe("SidebarNav", () => {
  beforeEach(() => {
    pathname.current = "/";
  });

  it("renders a labelled navigation landmark with every primary route", () => {
    render(<SidebarNav section="primary" />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = Array.from(nav.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/", "/calendar", "/tasks", "/life", "/planner"]);
  });

  it("marks only the current route with aria-current", () => {
    pathname.current = "/tasks/123";
    render(<SidebarNav section="primary" />);
    expect(screen.getByRole("link", { name: "Tasks" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
  });

  it("notifies the caller on a plain click, but not on a new-tab click", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(<SidebarNav section="secondary" onNavigate={onNavigate} />);
    const link = screen.getByRole("link", { name: "Settings" });
    // jsdom can't navigate; stop the default so the test only observes the callback.
    link.addEventListener("click", (event) => event.preventDefault());

    await user.keyboard("{Control>}");
    await user.click(link);
    await user.keyboard("{/Control}");
    expect(onNavigate).not.toHaveBeenCalled();

    await user.click(link);
    expect(onNavigate).toHaveBeenCalledOnce();
  });
});
