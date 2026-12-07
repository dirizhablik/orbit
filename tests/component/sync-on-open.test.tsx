import { render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const syncIfStaleAction = vi.fn<() => Promise<{ changed: boolean }>>();
vi.mock("@/app/(app)/sync-action", () => ({ syncIfStaleAction: () => syncIfStaleAction() }));

import { SyncOnOpen } from "@/components/layout/sync-on-open";

afterEach(() => {
  vi.resetAllMocks();
});

describe("SyncOnOpen", () => {
  it("calls the action once and refreshes when changed", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: true });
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

  it("does not refresh when unchanged", async () => {
    syncIfStaleAction.mockResolvedValue({ changed: false });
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
