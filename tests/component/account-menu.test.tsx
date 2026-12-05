import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AccountMenu } from "@/components/layout/account-menu";

describe("AccountMenu", () => {
  it("is closed by default and opens three items from the avatar", async () => {
    const user = userEvent.setup();
    render(<AccountMenu displayName="Sam" />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Account and settings" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Settings",
      "Data and privacy",
      "Sign out",
    ]);
    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings/account",
    );
  });

  it("closes on Escape and returns focus to the avatar", async () => {
    const user = userEvent.setup();
    render(<AccountMenu displayName="Sam" />);
    const avatar = screen.getByRole("button", { name: "Account and settings" });
    expect(avatar).toHaveAttribute("aria-haspopup", "menu");
    await user.click(avatar);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(avatar).toHaveFocus();
  });
});
