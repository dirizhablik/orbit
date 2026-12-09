import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@/modules/tasks/domain";
import { TaskIdSchema, type EventId, type LocalDate, type TaskId } from "@/modules/shared/domain";
import { instant, makeTask, zone } from "../unit/fixtures";

const editor = vi.hoisted(() => ({
  schedule: vi.fn(),
  taskOp: vi.fn(),
  useTaskList: vi.fn(<T,>(list: readonly T[]) => list),
}));
vi.mock("@/components/editor/editor-provider", () => ({
  useEditor: () => editor,
  useTaskList: editor.useTaskList,
  useEditorContext: () => {},
}));

import { InboxList } from "@/components/tasks/inbox-list";

const NY = zone("America/New_York");
const NOW = instant("2026-12-07T15:00:00Z"); // Mon Dec 7, 10:00am New York
const id = (n: number) => TaskIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const EV = "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as EventId;
const dueOn = (date: string) => ({ kind: "date" as const, date: date as LocalDate, timeZone: NY });

const groceries = makeTask({ id: id(1), title: "Buy groceries", estimateMinutes: 30 });
const essay = makeTask({ id: id(2), title: "Write essay", due: dueOn("2026-12-11") });
const books = makeTask({ id: id(3), title: "Return books", due: dueOn("2026-12-04") });
const call = makeTask({
  id: id(4),
  title: "Call mom",
  estimateMinutes: 45,
  block: {
    eventId: EV,
    start: instant("2026-12-01T20:00:00Z"), // Tue Dec 1, 3:00pm
    end: instant("2026-12-01T21:00:00Z"),
  },
});
const SLOTS: Record<TaskId, ReturnType<typeof instant> | null> = {
  [id(1)]: instant("2026-12-10T14:00:00Z"), // Thu 9:00am
  [id(2)]: null,
  [id(3)]: instant("2026-12-10T15:00:00Z"),
  [id(4)]: instant("2026-12-10T16:00:00Z"),
};

function renderInbox(tasks: Task[] = [groceries, essay, books, call]) {
  return render(
    <InboxList
      tasks={tasks}
      slots={SLOTS}
      asOf={42}
      now={NOW}
      zone={NY}
      timeFormat="12h"
      areas={[]}
    />,
  );
}

const row = (title: string) => screen.getByRole("button", { name: title }).closest("li")!;

beforeEach(() => {
  editor.schedule.mockClear();
  editor.taskOp.mockClear();
  editor.useTaskList.mockClear();
});

describe("InboxList", () => {
  it("shows each row in order with its slot, due and missed notes", () => {
    renderInbox();
    expect(editor.useTaskList).toHaveBeenCalledWith([groceries, essay, books, call], 42);
    const titles = screen.getAllByRole("listitem").map((li) => li.querySelector("[data-title]"));
    expect(titles.map((t) => t?.textContent)).toEqual([
      "Buy groceries",
      "Write essay",
      "Return books",
      "Call mom",
    ]);

    expect(within(row("Buy groceries")).getByText("Free Thu 9:00am")).toBeInTheDocument();
    expect(within(row("Buy groceries")).getByText("30 min")).toBeInTheDocument();

    const essayRow = row("Write essay");
    expect(within(essayRow).getByText("No free slot in 2 weeks")).toBeInTheDocument();
    expect(within(essayRow).queryByRole("button", { name: "Schedule then" })).toBeNull();
    expect(within(essayRow).getByText("Due Fri")).toBeInTheDocument();
    expect(within(essayRow).getByText("2h")).toBeInTheDocument();

    expect(within(row("Return books")).getByText("Overdue")).toHaveClass("text-destructive");
    expect(within(row("Call mom")).getByText("Was planned Tue 3:00pm")).toBeInTheDocument();
  });

  it("Schedule then puts the task in the row's slot", async () => {
    renderInbox();
    await userEvent.click(
      within(row("Buy groceries")).getByRole("button", { name: "Schedule then" }),
    );
    expect(editor.schedule).toHaveBeenCalledWith(
      { id: id(1), title: "Buy groceries", lifeAreaId: null, minutes: 30 },
      "2026-12-10T14:00:00Z",
      "Scheduled: Buy groceries, Thu 9:00am",
      undefined,
    );
  });

  it("scheduling a missed task replaces its old block", async () => {
    renderInbox();
    await userEvent.click(within(row("Call mom")).getByRole("button", { name: "Schedule then" }));
    expect(editor.schedule).toHaveBeenCalledWith(
      { id: id(4), title: "Call mom", lifeAreaId: null, minutes: 45 },
      "2026-12-10T16:00:00Z",
      "Scheduled: Call mom, Thu 11:00am",
      `event:${EV}`,
    );
  });

  it("the check circle sets the task done", async () => {
    renderInbox();
    await userEvent.click(screen.getByRole("button", { name: "Done: Buy groceries" }));
    expect(editor.taskOp).toHaveBeenCalledWith(
      "setTaskDone",
      { taskId: id(1), done: true },
      id(1),
      "Done: Buy groceries",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a row click opens the task card", async () => {
    renderInbox();
    await userEvent.click(within(row("Write essay")).getByText("No free slot in 2 weeks"));
    expect(screen.getByRole("dialog", { name: "Edit task" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Write essay");
  });

  it("says so when nothing is waiting", () => {
    renderInbox([]);
    expect(
      screen.getByText("Nothing waiting. Anything you add without a time lands here."),
    ).toBeInTheDocument();
  });
});
