import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ConnectionView } from "@/modules/integrations/application/views";
import type { Instant } from "@/modules/shared/domain";

const disconnectAction = vi.fn(async (_: FormData) => ({ ok: true as const }));
vi.mock("@/app/(app)/settings/connections-actions", () => ({
  connectCanvasAction: vi.fn(),
  disconnectAction: (formData: FormData) => disconnectAction(formData),
  syncNowAction: vi.fn(),
  saveCalendarSourcesAction: vi.fn(),
}));

import { ConnectionsPanel } from "@/components/settings/connections-panel";

beforeAll(() => {
  // jsdom has no showModal; the browser's version opens the dialog as modal.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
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
      errorCode={null}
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
      "Change or delete your events",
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
    for (const name of ["Choose calendars", "Sync now", "Disconnect"]) {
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
    expect(within(row).queryByRole("button", { name: "Sync now" })).toBeNull();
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
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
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

  it("error query shows the mapped message", () => {
    renderPanel({ errorCode: "google_denied" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Google sign-in didn't finish. Try connecting again.",
    );
  });

  it("never renders an unknown error code", () => {
    renderPanel({ errorCode: "<b>pwned</b>" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Something went wrong syncing. Orbit will try again.",
    );
    expect(screen.queryByText(/pwned/)).toBeNull();
  });
});
