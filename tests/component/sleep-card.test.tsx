process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { SleepCard } from "@/components/calendar/sleep-card";
import { EditorProvider, type EditorActions } from "@/components/editor/editor-provider";
import type { SleepBasic } from "@/modules/basics/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";

const NY = "America/New_York" as TimeZoneId;
const NIGHT = "2026-12-07" as LocalDate; // EST: New York = UTC-5

/** Monday night, 00:00 to 08:00 New York time (Tuesday morning). */
const night = (over: Partial<SleepBasic> = {}): SleepBasic => ({
  kind: "sleep",
  key: `${NIGHT}:sleep`,
  night: NIGHT,
  start: "2026-12-08T05:00:00.000Z" as Instant,
  end: "2026-12-08T13:00:00.000Z" as Instant,
  usual: { bed: 1440, wake: 1920 },
  moved: false,
  short: false,
  pinned: false,
  past: false,
  after: null,
  afterAt: null,
  beforeAt: null,
  before: null,
  ...over,
});

function renderCard(sleep = night()) {
  const change = vi.fn(async () => ({
    ok: true as const,
    savedAt: 0,
    undo: { night: NIGHT, previous: null },
  }));
  const actions = {
    moveSleep: vi.fn(change),
    resetSleep: vi.fn(change),
    undoSleep: vi.fn(async () => ({ ok: true as const, savedAt: 0 })),
  };
  const from = document.createElement("button");
  document.body.append(from);
  const onClose = vi.fn();
  render(
    <EditorProvider actions={actions as unknown as EditorActions}>
      <SleepCard sleep={sleep} zone={NY} timeFormat="24h" from={from} onClose={onClose} />
    </EditorProvider>,
  );
  return { actions, onClose };
}

describe("The sleep card", () => {
  it("shows Bed and Wake as 15-minute time selects set to the night, and no Back to Orbit's time", () => {
    renderCard();
    const card = screen.getByRole("dialog", { name: "Sleep" });
    const bed = within(card).getByRole("combobox", { name: "Bed" });
    const wake = within(card).getByRole("combobox", { name: "Wake" });
    expect(bed).toHaveValue("0");
    expect(wake).toHaveValue("480");
    const options = within(bed).getAllByRole("option");
    expect(options).toHaveLength(96);
    expect(options.slice(0, 3).map((o) => o.textContent)).toEqual(["00:00", "00:15", "00:30"]);
    expect(within(card).queryByRole("button", { name: "Back to Orbit's time" })).toBeNull();
  });

  it("changing Bed to 23:00 saves the night with its wake", () => {
    const { actions } = renderCard();
    fireEvent.change(screen.getByRole("combobox", { name: "Bed" }), { target: { value: "1380" } });
    expect(actions.moveSleep).toHaveBeenCalledWith({ night: NIGHT, bed: 1380, wake: 480 });
  });

  it("changing Wake to 07:30 saves the night with its bed", () => {
    const { actions } = renderCard();
    fireEvent.change(screen.getByRole("combobox", { name: "Wake" }), { target: { value: "450" } });
    expect(actions.moveSleep).toHaveBeenCalledWith({ night: NIGHT, bed: 0, wake: 450 });
  });

  it("a pinned night offers Back to Orbit's time, which resets the night and closes the card", () => {
    const { actions, onClose } = renderCard(night({ pinned: true }));
    fireEvent.click(screen.getByRole("button", { name: "Back to Orbit's time" }));
    expect(actions.resetSleep).toHaveBeenCalledWith({ night: NIGHT });
    expect(onClose).toHaveBeenCalled();
  });
});
