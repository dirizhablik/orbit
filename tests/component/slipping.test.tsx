process.env.TZ = "Asia/Tokyo"; // the laptop's zone differs from the profile's
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { SlippingList } from "@/components/calendar/slipping-list";
import { EditorProvider } from "@/components/editor/editor-provider";
import {
  canonicalInstant,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { SlippingRow } from "@/modules/insights/domain";

const NY = "America/New_York" as TimeZoneId;
const DATE = "2026-12-08" as LocalDate; // a Tuesday, EST
const AREA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HABIT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = canonicalInstant(Date.UTC(2026, 11, 8, 13, 0));
const SAT_930 = canonicalInstant(Date.UTC(2026, 11, 13, 14, 30)); // Sat 9:30am EST
const row = (over: Partial<SlippingRow>): SlippingRow => ({
  id: `slip:habit:${HABIT}`,
  title: "Gym",
  label: "Gym",
  areaId: AREA as never,
  days: 9,
  minutes: 60,
  checkoffOnly: false,
  checkoff: false,
  slot: SAT_930 as Instant,
  ...over,
});

function setup(rows: SlippingRow[], checkoffResult: { ok: boolean } = { ok: true }) {
  const editorActions = {
    create: vi.fn(async () => ({
      ok: true as const,
      savedAt: 0,
      id: "99999999-9999-4999-8999-999999999999" as never,
      undo: { kind: "delete", eventId: "99999999-9999-4999-8999-999999999999" } as never,
    })),
    update: vi.fn(),
    delete: vi.fn(),
    undo: vi.fn(),
    addTask: vi.fn(),
    updateTask: vi.fn(),
    setTaskDone: vi.fn(),
    deleteTask: vi.fn(),
    undoTask: vi.fn(),
    schedule: vi.fn(),
    addFromBar: vi.fn(),
    previewAdd: vi.fn(),
    skipMeal: vi.fn(),
    eatMeal: vi.fn(),
    moveMeal: vi.fn(),
    resetMeal: vi.fn(),
    undoMeal: vi.fn(),
    moveSleep: vi.fn(),
    resetSleep: vi.fn(),
    undoSleep: vi.fn(),
    batch: vi.fn(),
    undoBatch: vi.fn(),
    answerArea: vi.fn(),
  };
  const ok = async () => ({ ok: true as const, savedAt: 0 });
  const actions = {
    dismiss: vi.fn(ok),
    log: vi.fn(ok),
    checkoff: vi.fn(async () => ({ ...checkoffResult, savedAt: 0, checked: true }) as never),
  };
  render(
    <EditorProvider actions={editorActions}>
      <SlippingList
        rows={rows}
        date={DATE}
        now={NOW}
        zone={NY}
        timeFormat="12h"
        areas={[]}
        actions={actions}
      />
    </EditorProvider>,
  );
  return { editorActions, ...actions };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

describe("Slipping", () => {
  it("lists rows in the order given with their days", () => {
    setup([row({}), row({ id: "slip:person:p1", title: "See Sam", label: "Sam", days: 12 })]);
    expect(screen.getByRole("heading", { name: "Slipping" })).toBeTruthy();
    expect(screen.getByText("9 days")).toBeTruthy();
    expect(screen.getByText("12 days")).toBeTruthy();
  });

  it("renders two rows most overdue first, and 1 day for a single day", () => {
    setup([row({ days: 12 }), row({ id: "slip:habit:h2", title: "Read", label: "Read", days: 1 })]);
    const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Gym");
    expect(items[0]).toContain("12 days");
    expect(items[1]).toContain("Read");
    expect(items[1]).toContain("1 day");
    expect(items[1]).not.toContain("1 days");
  });

  it("plans a person row in the person's area", async () => {
    const PERSON_AREA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const { editorActions } = setup([
      row({ id: "slip:person:p1", title: "See Sam", label: "Sam", areaId: PERSON_AREA as never }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /^Plan / }));
    await act(() => Promise.resolve());
    expect(editorActions.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "See Sam", lifeAreaId: PERSON_AREA }),
    );
  });

  it("hiding one row leaves the other", () => {
    setup([row({}), row({ id: "slip:habit:h2", title: "Read", label: "Read" })]);
    fireEvent.click(screen.getByRole("button", { name: "Hide Gym for today" }));
    expect(screen.queryByText("Gym")).toBeNull();
    expect(screen.getByText("Read")).toBeTruthy();
  });

  it("plans the slot: books the event, toasts, logs without a title, hides the row", async () => {
    const { editorActions, log } = setup([row({})]);
    fireEvent.click(screen.getByRole("button", { name: /^Plan / }));
    await act(() => Promise.resolve());
    expect(editorActions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Gym",
        lifeAreaId: AREA,
        timing: {
          kind: "timed",
          start: SAT_930,
          end: canonicalInstant(Date.parse(SAT_930) + 60 * 60_000),
        },
      }),
    );
    expect(screen.getByText(/^Scheduled: Gym, .* 9:30am$/)).toBeTruthy();
    expect(log).toHaveBeenCalledWith({
      kind: "habit_slot",
      areaId: AREA,
      at: SAT_930,
      outcome: "accepted",
    });
    expect(screen.queryByRole("heading", { name: "Slipping" })).toBeNull();
  });

  it("disables Plan without a slot", () => {
    setup([row({ slot: null })]);
    const button = screen.getByRole("button", { name: "No free time this week" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows Done today instead of Plan for a check-off-only habit", async () => {
    const { checkoff } = setup([row({ checkoffOnly: true, checkoff: true })]);
    expect(screen.queryByRole("button", { name: /^Plan / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Done today" }));
    expect(checkoff).toHaveBeenCalledWith({ habitId: HABIT });
    expect(screen.queryByRole("heading", { name: "Slipping" })).toBeNull();
  });

  it("shows Done today next to Plan for a habit that counts both", () => {
    setup([row({ checkoff: true })]);
    expect(screen.getByRole("button", { name: /^Plan / })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done today" })).toBeTruthy();
  });

  it("a failed Done today brings the row back and says Couldn't save", async () => {
    setup([row({ checkoffOnly: true, checkoff: true })], { ok: false });
    fireEvent.click(screen.getByRole("button", { name: "Done today" }));
    await act(() => Promise.resolve());
    expect(screen.getByText("Gym")).toBeTruthy();
    expect(screen.getByText("Couldn't save")).toBeTruthy();
  });

  it("shows the label, not the block title, in the row, the hide label and the toast", async () => {
    const { editorActions } = setup([row({ title: "run", label: "Cardio" })]);
    expect(screen.getByText("Cardio")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide Cardio for today" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Plan / }));
    await act(() => Promise.resolve());
    expect(editorActions.create).toHaveBeenCalledWith(expect.objectContaining({ title: "run" }));
    expect(screen.getByText(/^Scheduled: Cardio, /)).toBeTruthy();
  });

  it("hides a row for today and logs it as dismissed", () => {
    const { dismiss, log } = setup([row({})]);
    fireEvent.click(screen.getByRole("button", { name: "Hide Gym for today" }));
    expect(dismiss).toHaveBeenCalledWith({ id: `slip:habit:${HABIT}`, date: DATE });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ outcome: "dismissed" }));
    expect(screen.queryByRole("heading", { name: "Slipping" })).toBeNull();
  });

  it("shows no heading without rows", () => {
    setup([]);
    expect(screen.queryByRole("heading", { name: "Slipping" })).toBeNull();
  });
});
