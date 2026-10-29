import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MobileNav } from "@/components/layout/mobile-nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/calendar" }));

describe("MobileNav", () => {
  it("opens an accessible dialog with the navigation and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<MobileNav />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open navigation menu" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleDescription("Main navigation");
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
