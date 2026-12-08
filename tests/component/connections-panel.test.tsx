import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ConnectionView } from "@/modules/integrations/application/views";
import type { Instant } from "@/modules/shared/domain";

type Result = { ok: true } | { ok: false; message: string };
const disconnectAction = vi.fn(async (_: FormData): Promise<Result> => ({ ok: true }));
const syncNowAction = vi.fn(async (): Promise<Result> => ({ ok: true }));
vi.mock("@/app/(app)/settings/connections-actions", () => ({
  connectCanvasAction: vi.fn(),
  disconnectAction: (formData: FormData) => disconnectAction(formData),
  syncNowAction: () => syncNowAction(),
  saveCalendarSourcesAction: vi.fn(),
}));

import { connectionErrorMessage } from "@/components/settings/connection-errors";
import { ConnectionsPanel } from "@/components/settings/connections-panel";

beforeAll(() => {
  // jsdom has no showModal or close; the browser's versions also trap and restore focus.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  disconnectAction.mockClear();
  syncNowAction.mockClear();
});

const NOW = "2026-12-05T15:00:00.000Z" as Instant;

const google = (over: Partial<ConnectionView> = {}): ConnectionView => ({
  provider: "google",
  status: "active",
  accountLabel: "student@example.com",
  lastSyncedAt: "2026-12-05T14:57:00.000Z" as Instant,
  lastErrorCode: null,
  sources: [
    { id: "s1", name: "Dance team", color: "#c2459a", included: true, defaultLifeAreaId: null },
    { id: "s2", name: "Taekwondo", color: null, included: true, defaultLifeAreaId: null },
    { id: "s3", name: "Holidays", color: null, included: false, defaultLifeAreaId: null },
  ] as ConnectionView["sources"],
  ...over,
});

function renderPanel(props: Partial<Parameters<typeof ConnectionsPanel>[0]> = {}) {
  return render(
    <ConnectionsPanel
      connections={[]}
      areas={[]}
      now={NOW}
      errorMessage={null}
      picked={false}
      {...props}
    />,
  );
}

describe("ConnectionsPanel", () => {
  it("not connected shows Connect for both with the can/can't lists", () => {
    renderPanel();
    const googleRow = screen.getByRole("region", { name: "Google Calendar" });
    const connect = within(googleRow).getByRole("link", { name: "Connect Google Calendar" });
    expect(connect).toHaveAttribute("href", "/api/connections/google/start");
    expect(within(googleRow).getByText("See events on the calendars you pick.")).toBeVisible();
    for (const cant of [
      "See calendars you didn't pick",
      "Change or delete anything in Google Calendar",
      "Read your email",
    ]) {
      expect(within(googleRow).getByText(cant)).toBeVisible();
    }

    const canvasRow = screen.getByRole("region", { name: "Canvas" });
    expect(within(canvasRow).getByRole("button", { name: "Connect Canvas" })).toBeVisible();
    expect(
      within(canvasRow).getByText(
        "See assignments, due dates and course events from your calendar feed.",
      ),
    ).toBeVisible();
    for (const cant of [
      "Submit or change your work",
      "See grades or messages",
      "Post anything for you",
    ]) {
      expect(within(canvasRow).getByText(cant)).toBeVisible();
    }
  });

  it("shows when Google last synced and how many calendars", () => {
    renderPanel({ connections: [google()] });
    const row = screen.getByRole("region", { name: "Google Calendar" });
    expect(within(row).getByText("Synced 3 min ago. 2 calendars.")).toBeVisible();
    for (const name of [
      "Choose calendars",
      "Sync now, Google Calendar",
      "Disconnect, Google Calendar",
    ]) {
      expect(within(row).getByRole("button", { name })).toBeVisible();
    }
  });

  it("needs_reauth shows the reconnect message", () => {
    renderPanel({
      connections: [google({ status: "needs_reauth", lastErrorCode: "google_reauth" })],
    });
    const row = screen.getByRole("region", { name: "Google Calendar" });
    expect(
      within(row).getByText("Google stopped Orbit's access. Reconnect Google Calendar."),
    ).toBeVisible();
    expect(within(row).getByRole("link", { name: "Reconnect Google Calendar" })).toHaveAttribute(
      "href",
      "/api/connections/google/start",
    );
    expect(within(row).queryByRole("button", { name: "Sync now, Google Calendar" })).toBeNull();
  });

  it("Canvas keeps its actions when Google needs reauth", async () => {
    const canvas: ConnectionView = {
      provider: "canvas",
      status: "active",
      accountLabel: null,
      lastSyncedAt: "2026-12-05T14:00:00.000Z" as Instant,
      lastErrorCode: null,
      sources: [],
    };
    renderPanel({
      connections: [google({ status: "needs_reauth", lastErrorCode: "google_reauth" }), canvas],
    });
    const googleRow = screen.getByRole("region", { name: "Google Calendar" });
    expect(
      within(googleRow).getByRole("link", { name: "Reconnect Google Calendar" }),
    ).toBeVisible();
    expect(within(googleRow).queryByRole("button", { name: /^Sync/ })).toBeNull();

    const canvasRow = screen.getByRole("region", { name: "Canvas" });
    expect(within(canvasRow).getByText("Synced 1 hr ago.")).toBeVisible();
    expect(within(canvasRow).getByRole("button", { name: "Disconnect, Canvas" })).toBeEnabled();
    await userEvent.click(within(canvasRow).getByRole("button", { name: "Sync now, Canvas" }));
    await waitFor(() => expect(syncNowAction).toHaveBeenCalledTimes(1));
  });

  it("canvas connect opens the feed link field with the help copy", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Connect Canvas" }));
    expect(screen.getByLabelText("Calendar Feed link")).toHaveAccessibleDescription(
      "In Canvas, open Calendar, then Calendar Feed, and copy the link.",
    );
  });

  it("disconnect asks for confirmation with the dialog copy", async () => {
    renderPanel({ connections: [google()] });
    await userEvent.click(screen.getByRole("button", { name: "Disconnect, Google Calendar" }));
    const dialog = screen.getByRole("dialog", { name: "Disconnect Google Calendar?" });
    expect(
      within(dialog).getByText(
        "Orbit stops syncing, deletes its access, and removes the events it brought in.",
      ),
    ).toBeVisible();
    expect(disconnectAction).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(disconnectAction).toHaveBeenCalledTimes(1));
    expect(disconnectAction.mock.calls[0]![0].get("provider")).toBe("google");
  });

  it("a failed disconnect closes the dialog first, then shows the message", async () => {
    disconnectAction.mockResolvedValueOnce({ ok: false, message: "Couldn't finish. Try again." });
    const close = vi.spyOn(HTMLDialogElement.prototype, "close");
    renderPanel({ connections: [google()] });
    await userEvent.click(screen.getByRole("button", { name: "Disconnect, Google Calendar" }));
    const dialog = screen.getByRole("dialog", { name: "Disconnect Google Calendar?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't finish. Try again.");
  });

  // The page maps `?error=` with connectionErrorMessage on the server; only the copy comes here.
  it("error query shows the mapped message", () => {
    renderPanel({ errorMessage: connectionErrorMessage("google_denied") });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Google sign-in didn't finish. Try connecting again.",
    );
  });
});
