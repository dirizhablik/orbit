import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const editor = vi.hoisted(() => ({ taskOp: vi.fn() }));
vi.mock("@/components/editor/editor-provider", () => ({ useEditor: () => editor }));

import { AddBar } from "@/components/layout/add-bar";
import type { TimeZoneId } from "@/modules/shared/domain";

const props = { zone: "America/New_York" as TimeZoneId, areas: [], timeFormat: "12h" } as const;

const box = () => screen.getByLabelText("Add something or ask Orbit");

beforeEach(() => editor.taskOp.mockClear());

describe("AddBar", () => {
  it("Enter adds the text to the Inbox, clears the input, and toasts the result's title", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "buy groceries{Enter}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "addTask",
      { text: "buy groceries" },
      null,
      expect.any(Function),
    );
    expect(box()).toHaveValue("");
    const text = editor.taskOp.mock.calls[0]?.[3] as (r: { title: string }) => string;
    expect(text({ title: "Buy groceries" })).toBe("Added to Inbox: Buy groceries");
    expect(screen.queryByText("Adding arrives with tasks.")).toBeNull();
  });

  it("empty or blank text sends nothing", async () => {
    render(<AddBar {...props} />);
    await userEvent.type(box(), "{Enter}");
    await userEvent.type(box(), "   {Enter}");
    expect(editor.taskOp).not.toHaveBeenCalled();
  });

  it("/ focuses the input", async () => {
    render(<AddBar {...props} />);
    await userEvent.keyboard("/");
    expect(box()).toHaveFocus();
  });
});
