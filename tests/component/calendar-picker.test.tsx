import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConnectionView } from "@/modules/integrations/application/views";
import type { Instant, LifeAreaId } from "@/modules/shared/domain";

const saveCalendarSourcesAction = vi.fn(async (_: FormData) => ({ ok: true as const }));
vi.mock("@/app/(app)/settings/connections-actions", () => ({
  connectCanvasAction: vi.fn(),
  disconnectAction: vi.fn(),
  syncNowAction: vi.fn(),
  saveCalendarSourcesAction: (formData: FormData) => saveCalendarSourcesAction(formData),
}));

import { CalendarPicker } from "@/components/settings/calendar-picker";
import { ConnectionsPanel } from "@/components/settings/connections-panel";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const AREA = "33333333-3333-4333-8333-333333333333" as LifeAreaId;

const sources = [
  { id: S1, name: "Dance team", color: "#c2459a", included: true, defaultLifeAreaId: null },
  { id: S2, name: "Canvas (in Google)", color: null, included: false, defaultLifeAreaId: null },
] as ConnectionView["sources"];
const areas = [{ id: AREA, name: "Dance" }];

const HINT =
  "If you added your Canvas calendar inside Google, leave it unchecked here and connect Canvas below, so items don't show twice.";

describe("CalendarPicker", () => {
  it("opens when picked=google", () => {
    const google: ConnectionView = {
      provider: "google",
      status: "active",
      accountLabel: null,
      lastSyncedAt: null,
      lastErrorCode: null,
      sources,
    };
    render(
      <ConnectionsPanel
        connections={[google]}
        areas={areas}
        now={"2026-12-05T15:00:00.000Z" as Instant}
        errorMessage={null}
        picked
      />,
    );
    expect(screen.getByRole("switch", { name: "Include Dance team" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Choose calendars" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("toggling include and area submits the choices", async () => {
    const onResult = vi.fn();
    render(<CalendarPicker sources={sources} areas={areas} onResult={onResult} />);

    await userEvent.click(screen.getByRole("switch", { name: "Include Dance team" }));
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Area for Dance team" }),
      AREA,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveCalendarSourcesAction).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(String(saveCalendarSourcesAction.mock.calls[0]![0].get("sources")));
    expect(sent).toEqual([
      { sourceId: S1, included: false, defaultLifeAreaId: AREA },
      { sourceId: S2, included: false, defaultLifeAreaId: null },
    ]);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith({ ok: true }));
  });

  it("shows the Canvas hint", () => {
    render(<CalendarPicker sources={sources} areas={areas} onResult={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Google calendars" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(HINT)).toBeVisible();
  });
});
