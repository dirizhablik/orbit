import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { WhichArea } from "@/components/calendar/which-area";
import { EditorProvider } from "@/components/editor/editor-provider";
import { SideSkeleton } from "@/components/layout/skeleton";
import TodayLoading from "@/app/(app)/loading";
import WeekLoading from "@/app/(app)/week/loading";
import AreasLoading from "@/app/(app)/areas/loading";
import MeLoading from "@/app/(app)/me/loading";
import InboxLoading from "@/app/(app)/inbox/loading";
import type { UnsureRow } from "@/modules/area-guess/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { EventId, LifeAreaId } from "@/modules/shared/domain";

const GYM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const SCHOOL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const OLD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LifeAreaId;
const area = (id: LifeAreaId, name: string, archived = false) =>
  ({
    id,
    name,
    color: "#336699",
    kind: "other",
    sortOrder: 0,
    archivedAt: archived ? "2026-01-01T00:00:00.000Z" : null,
  }) as unknown as LifeArea;
const AREAS = [area(GYM, "Gym"), area(SCHOOL, "School"), area(OLD, "Old", true)];
const eventId = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as EventId;
const row = (n: number, title: string, over: Partial<UnsureRow> = {}): UnsureRow => ({
  eventId: eventId(n),
  title,
  guessAreaId: GYM,
  guessAlsoId: null,
  ...over,
});

function setup(rows: UnsureRow[], result: { ok: boolean } = { ok: true }) {
  const editorActions = Object.fromEntries(
    [
      "create",
      "update",
      "delete",
      "undo",
      "answerArea",
      "addTask",
      "updateTask",
      "setTaskDone",
      "deleteTask",
      "undoTask",
      "schedule",
      "addFromBar",
      "previewAdd",
      "skipMeal",
      "eatMeal",
      "moveMeal",
      "resetMeal",
      "undoMeal",
    ].map((k) => [k, vi.fn()]),
  ) as never;
  const answer = vi.fn(async () => ({ ...result, savedAt: 0, updated: 1 }) as never);
  const ui = (r: UnsureRow[]) => (
    <EditorProvider actions={editorActions}>
      <WhichArea rows={r} areas={AREAS} answer={answer} />
    </EditorProvider>
  );
  const { rerender } = render(ui(rows));
  return { answer, rerender: (r: UnsureRow[]) => rerender(ui(r)) };
}

const titles = () =>
  screen.queryAllByRole("listitem").map((li) => li.querySelector("[data-title]")?.textContent);

describe("Which area?", () => {
  it("renders the rows in the order given (newest first) under the heading", () => {
    setup([row(1, "Lift"), row(2, "Swim"), row(3, "Lecture", { guessAreaId: SCHOOL })]);
    expect(screen.getByRole("heading", { name: "Which area?" })).toBeTruthy();
    expect(titles()).toEqual(["Lift", "Swim", "Lecture"]);
    expect(screen.getAllByRole("button", { name: "Gym?" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "School?" })).toBeTruthy();
  });

  it("no rows, no heading", () => {
    setup([]);
    expect(screen.queryByRole("heading", { name: "Which area?" })).toBeNull();
  });

  it("the guess answers with it, hides the row at once and toasts", async () => {
    const { answer } = setup([row(1, "Lift"), row(2, "Swim")]);
    fireEvent.click(screen.getAllByRole("button", { name: "Gym?" })[0]!);
    expect(titles()).toEqual(["Swim"]);
    expect(answer).toHaveBeenCalledWith({
      eventId: eventId(1),
      lifeAreaId: GYM,
      alsoLifeAreaId: null,
    });
    expect(await screen.findByText("Sorted: Lift → Gym")).toBeTruthy();
  });

  it("a two-area guess asks for both and sends both", async () => {
    const { answer } = setup([row(1, "Lecture", { guessAreaId: SCHOOL, guessAlsoId: GYM })]);
    fireEvent.click(screen.getByRole("button", { name: "School and Gym?" }));
    expect(answer).toHaveBeenCalledWith({
      eventId: eventId(1),
      lifeAreaId: SCHOOL,
      alsoLifeAreaId: GYM,
    });
    expect(await screen.findByText("Sorted: Lecture → School and Gym")).toBeTruthy();
  });

  it("Other opens a picker of active areas; a pick answers with that area alone", async () => {
    const { answer } = setup([row(1, "Lift", { guessAlsoId: SCHOOL })]);
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    const picker = screen.getByRole("combobox", { name: "Area for Lift" });
    const options = [...picker.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["Choose an area", "Gym", "School"]);
    fireEvent.change(picker, { target: { value: SCHOOL } });
    expect(answer).toHaveBeenCalledWith({
      eventId: eventId(1),
      lifeAreaId: SCHOOL,
      alsoLifeAreaId: null,
    });
    expect(titles()).toEqual([]);
    expect(await screen.findByText("Sorted: Lift → School")).toBeTruthy();
  });

  it("✕ leaves it unsorted: sends no area, hides the row, no Sorted toast", async () => {
    const { answer } = setup([row(1, "Lift")]);
    fireEvent.click(screen.getByRole("button", { name: "Leave Lift unsorted" }));
    expect(answer).toHaveBeenCalledWith({
      eventId: eventId(1),
      lifeAreaId: null,
      alsoLifeAreaId: null,
    });
    expect(screen.queryByRole("heading", { name: "Which area?" })).toBeNull();
    await act(() => Promise.resolve());
    expect(screen.queryByText(/^Sorted:/)).toBeNull();
  });

  it("an answered row stays hidden when the same rows come back", async () => {
    const rows = [row(1, "Lift"), row(2, "Swim")];
    const { rerender } = setup(rows);
    fireEvent.click(screen.getByRole("button", { name: "Leave Lift unsorted" }));
    await act(() => Promise.resolve());
    rerender(rows);
    expect(titles()).toEqual(["Swim"]);
  });

  it("a failed answer brings the row back and says Couldn't save", async () => {
    setup([row(1, "Lift")], { ok: false });
    fireEvent.click(screen.getByRole("button", { name: "Gym?" }));
    expect(await screen.findByText("Couldn't save")).toBeTruthy();
    expect(titles()).toEqual(["Lift"]);
    expect(screen.queryByText(/^Sorted:/)).toBeNull();
  });
});

describe("Loading placeholders", () => {
  it.each([
    ["Today", TodayLoading],
    ["Week", WeekLoading],
    ["Areas", AreasLoading],
    ["Me", MeLoading],
    ["Inbox", InboxLoading],
  ])("%s renders a busy skeleton with no text", (_, Loading) => {
    const { container } = render(<Loading />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(container.textContent).toBe("");
  });

  it("a side section's placeholder is busy and has no text", () => {
    const { container } = render(<SideSkeleton />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(container.textContent).toBe("");
  });
});
