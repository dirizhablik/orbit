import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScopeDialog } from "@/components/editor/scope-dialog";

// The page behind the modal dialog is aria-hidden, so only the dialog's buttons are listed.
const choices = () => screen.queryAllByRole("button").map((b) => b.textContent);

function setup(ask: Parameters<typeof ScopeDialog>[0]["ask"]) {
  const onChoose = vi.fn();
  const onCancel = vi.fn();
  const { unmount } = render(
    <>
      <button>outside</button>
      <ScopeDialog ask={ask} onChoose={onChoose} onCancel={onCancel} />
    </>,
  );
  return { onChoose, onCancel, unmount };
}

describe("ScopeDialog", () => {
  it("offers three choices; the first occurrence hides This and following; a series-only change hides This event", () => {
    const { onChoose, unmount } = setup({ kind: "change", first: false, seriesOnly: false });
    expect(screen.getByRole("alertdialog", { name: "Change repeating event" })).toBeVisible();
    expect(choices()).toEqual(["This event", "This and following events", "All events", "Cancel"]);
    fireEvent.click(screen.getByRole("button", { name: "This and following events" }));
    expect(onChoose).toHaveBeenCalledWith("following");
    unmount();

    const first = setup({ kind: "delete", first: true, seriesOnly: false });
    expect(screen.getByRole("alertdialog", { name: "Delete repeating event" })).toBeVisible();
    expect(choices()).toEqual(["This event", "All events", "Cancel"]);
    first.unmount();

    setup({ kind: "change", first: false, seriesOnly: true });
    expect(choices()).toEqual(["This and following events", "All events", "Cancel"]);
  });

  it("a series-only change on the first occurrence offers only All events", () => {
    setup({ kind: "change", first: true, seriesOnly: true });
    expect(choices()).toEqual(["All events", "Cancel"]);
  });

  it("is closed while there is nothing to ask", () => {
    setup(null);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Escape cancels", () => {
    const { onCancel, onChoose } = setup({ kind: "change", first: false, seriesOnly: false });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("Cancel cancels", () => {
    const { onCancel } = setup({ kind: "delete", first: false, seriesOnly: false });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("focus starts on the first choice and stays in the dialog", () => {
    setup({ kind: "change", first: false, seriesOnly: true });
    expect(screen.getByRole("button", { name: "This and following events" })).toHaveFocus();
    screen.getByText("outside").focus(); // the page behind: focus comes back
    expect(screen.getByRole("alertdialog")).toContainElement(document.activeElement as HTMLElement);
  });
});
