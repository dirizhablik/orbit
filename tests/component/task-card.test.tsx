import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventId, LocalDate } from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { instant, makeTask, zone } from "../unit/fixtures";

const editor = vi.hoisted(() => ({ taskOp: vi.fn() }));
vi.mock("@/components/editor/editor-provider", () => ({ useEditor: () => editor }));

import { TaskCard } from "@/components/tasks/task-card";

const NY = zone("America/New_York");
const onClose = vi.fn();
const task = makeTask({ title: "Buy groceries", estimateMinutes: 30 });

function renderCard(t: Task = task) {
  render(<TaskCard task={t} areas={[]} zone={NY} onClose={onClose} />);
}

beforeEach(() => {
  editor.taskOp.mockClear();
  onClose.mockClear();
});

describe("TaskCard", () => {
  it("sends only the changed length on close", async () => {
    renderCard();
    await userEvent.selectOptions(screen.getByLabelText("Length"), "45");
    await userEvent.keyboard("{Escape}");
    expect(editor.taskOp).toHaveBeenCalledTimes(1);
    expect(editor.taskOp).toHaveBeenCalledWith(
      "updateTask",
      { taskId: task.id, patch: { estimateMinutes: 45 } },
      task.id,
      "Task updated",
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("sends nothing when nothing changed", async () => {
    renderCard();
    await userEvent.keyboard("{Escape}");
    expect(editor.taskOp).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("sends a new due date in the profile zone, and a cleared title is not sent", async () => {
    renderCard();
    await userEvent.clear(screen.getByRole("textbox", { name: "Title" }));
    // jsdom has no date picker: type into the field as a browser that accepts text would.
    const due = screen.getByLabelText("Due");
    await userEvent.type(due, "2026-12-11");
    await userEvent.keyboard("{Escape}");
    expect(editor.taskOp).toHaveBeenCalledWith(
      "updateTask",
      { taskId: task.id, patch: { due: { kind: "date", date: "2026-12-11", timeZone: NY } } },
      task.id,
      "Task updated",
    );
  });

  it("lengths run from 15 minutes to 8 hours in 15-minute steps", () => {
    renderCard();
    const options = [...(screen.getByLabelText("Length") as HTMLSelectElement).options];
    expect(options.map((o) => Number(o.value))).toEqual(
      Array.from({ length: 32 }, (_, i) => 15 * (i + 1)),
    );
    expect(options.map((o) => o.textContent).slice(0, 6)).toEqual([
      "15 min",
      "30 min",
      "45 min",
      "1h",
      "1h 15m",
      "1h 30m",
    ]);
  });

  it("Delete deletes the task", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(editor.taskOp).toHaveBeenCalledWith(
      "deleteTask",
      { taskId: task.id },
      task.id,
      "Task deleted",
    );
    expect(editor.taskOp).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("a Canvas task shows its title and due read-only and can't be deleted", () => {
    renderCard(
      makeTask({
        title: "Problem set 4",
        source: "canvas",
        due: { kind: "date", date: "2026-12-11" as LocalDate, timeZone: NY },
      }),
    );
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(screen.getByText("Problem set 4")).toBeInTheDocument();
    expect(screen.queryByLabelText("Due")).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("a task with a block can't be deleted", () => {
    renderCard(
      makeTask({
        block: {
          eventId: "9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a" as EventId,
          start: instant("2026-12-10T14:00:00Z"),
          end: instant("2026-12-10T15:00:00Z"),
        },
      }),
    );
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});
