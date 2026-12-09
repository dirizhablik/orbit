"use client";

import { useId, useState } from "react";
import { formatDayTitle } from "@/components/calendar/format";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "@/components/editor/editor-provider";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  LocalDateSchema,
  localDateAt,
  type LifeAreaId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { TaskTitleSchema, taskLength, type Task, type TaskPatch } from "@/modules/tasks/domain";
import { lengthText } from "./format";

const INPUT =
  "h-8 min-w-0 rounded-md border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const LABEL = "text-[13px] text-muted-foreground";
const LENGTHS = Array.from({ length: 32 }, (_, i) => 15 * (i + 1)); // 15 min to 8 hours

/** The due day as a local date in `zone`, or "" without one. */
function dueDate(task: Task, zone: TimeZoneId): string {
  const { due } = task;
  if (due === null) return "";
  return due.kind === "date" ? due.date : localDateAt(Date.parse(due.at), zone);
}

/**
 * A task's fields, edited in place; every way out saves the changed ones as one update. Canvas
 * tasks keep the title and due Canvas gives them; Delete is for unscheduled Orbit tasks only.
 */
export function TaskCard({
  task,
  areas,
  zone,
  onClose,
}: {
  task: Task;
  areas: readonly LifeArea[];
  zone: TimeZoneId;
  onClose(): void;
}) {
  const { taskOp } = useEditor();
  const id = useId();
  const canvas = task.source === "canvas";
  const [title, setTitle] = useState(task.title);
  const [lifeAreaId, setArea] = useState(task.lifeAreaId);
  const [minutes, setMinutes] = useState(taskLength(task));
  const [due, setDue] = useState(dueDate(task, zone));
  const areaOptions = areas.filter((a) => a.archivedAt === null || a.id === lifeAreaId);

  function save() {
    const patch: TaskPatch = {};
    const newTitle = TaskTitleSchema.safeParse(title);
    if (newTitle.success && newTitle.data !== task.title) patch.title = newTitle.data;
    if (lifeAreaId !== task.lifeAreaId) patch.lifeAreaId = lifeAreaId;
    if (minutes !== taskLength(task)) patch.estimateMinutes = minutes;
    if (due !== dueDate(task, zone)) {
      const date = LocalDateSchema.safeParse(due).data;
      if (date || due === "") patch.due = date ? { kind: "date", date, timeZone: zone } : null;
    }
    if (Object.keys(patch).length > 0) {
      taskOp("updateTask", { taskId: task.id, patch }, task.id, "Task updated");
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && save()}>
      <DialogContent aria-describedby={undefined} className="w-[min(380px,calc(100%-32px))] p-5">
        <DialogTitle className="sr-only">Edit task</DialogTitle>
        <div className="flex flex-col gap-3">
          {canvas ? (
            <p className="text-[19px] font-semibold tracking-[-0.01em]">{task.title}</p>
          ) : (
            <>
              <label htmlFor={`${id}title`} className="sr-only">
                Title
              </label>
              <input
                id={`${id}title`}
                value={title}
                maxLength={500}
                onChange={(e) => setTitle(e.target.value)}
                className="-mx-1 rounded-md px-1 py-0.5 text-[19px] font-semibold tracking-[-0.01em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </>
          )}
          <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
            <label htmlFor={`${id}area`} className={LABEL}>
              Area
            </label>
            <select
              id={`${id}area`}
              value={lifeAreaId ?? ""}
              onChange={(e) => setArea((e.target.value || null) as LifeAreaId | null)}
              className={INPUT}
            >
              <option value="">No area</option>
              {areaOptions.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </select>

            <label htmlFor={`${id}length`} className={LABEL}>
              Length
            </label>
            <select
              id={`${id}length`}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              className={INPUT}
            >
              {LENGTHS.map((m) => (
                <option key={m} value={m}>
                  {lengthText(m)}
                </option>
              ))}
            </select>

            {canvas ? (
              due && (
                <>
                  <span className={LABEL}>Due</span>
                  <span className="text-sm">{formatDayTitle(due)}</span>
                </>
              )
            ) : (
              <>
                <label htmlFor={`${id}due`} className={LABEL}>
                  Due
                </label>
                <input
                  id={`${id}due`}
                  type="date"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  className={INPUT}
                />
              </>
            )}
          </div>

          {!canvas && task.block === null && (
            <div className="flex border-t pt-3">
              <button
                type="button"
                onClick={() => {
                  taskOp("deleteTask", { taskId: task.id }, task.id, "Task deleted");
                  onClose();
                }}
                className="rounded-md px-2 py-1 text-sm font-medium text-destructive hover:bg-muted"
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
