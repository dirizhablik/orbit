import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const syncIfStaleAction = vi.fn<() => Promise<{ changed: boolean; guessed: boolean }>>();
vi.mock("@/app/(app)/sync-action", () => ({ syncIfStaleAction: () => syncIfStaleAction() }));

import { EditorProvider, useEditor, type EditorActions } from "@/components/editor/editor-provider";
import { SyncOnOpen } from "@/components/layout/sync-on-open";

afterEach(() => {
  vi.resetAllMocks();
});

describe("SyncOnOpen", () => {
  it("calls the action once and refreshes when changed", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: true, guessed: false });
    // StrictMode runs effects twice: the ref guard keeps it to one call.
    const { rerender } = render(
      <StrictMode>
        <SyncOnOpen />
      </StrictMode>,
    );
    rerender(
      <StrictMode>
        <SyncOnOpen />
      </StrictMode>,
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(syncIfStaleAction).toHaveBeenCalledTimes(1);
  });

  function Revision() {
    return <p data-testid="revision">{useEditor().revision}</p>;
  }

  it("tells the editor the calendar changed, so a live Ask answer freezes", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: true, guessed: false });
    render(
      <EditorProvider actions={{} as EditorActions}>
        <SyncOnOpen />
        <Revision />
      </EditorProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("revision")).toHaveTextContent("1"));
  });

  it("area guesses only refresh: they leave a live Ask answer live", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: false, guessed: true });
    render(
      <EditorProvider actions={{} as EditorActions}>
        <SyncOnOpen />
        <Revision />
      </EditorProvider>,
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("revision")).toHaveTextContent("0");
  });

  it("does not refresh when unchanged", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: false, guessed: false });
    render(<SyncOnOpen />);
    await waitFor(() => expect(syncIfStaleAction).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("swallows a failure", async () => {
    syncIfStaleAction.mockRejectedValue(new Error("network"));
    render(<SyncOnOpen />);
    await waitFor(() => expect(syncIfStaleAction).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
  });
});
