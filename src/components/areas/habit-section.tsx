"use client";

import { useId, useState } from "react";
import {
  deleteHabitAction,
  toggleCheckoffAction,
  updateHabitAction,
} from "@/app/(app)/areas/actions";
import { dayLabel } from "@/components/tasks/format";
import { Button } from "@/components/ui/button";
import { WeekSquares } from "@/components/week-squares";
import { cn } from "@/lib/utils";
import { cadenceText, type Habit } from "@/modules/habits/domain";
import type { AreaDetail } from "@/modules/insights/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import { Confirm, HabitDialog, type HabitFields } from "./area-forms";
import { ROW, RowMenu, SECTION_HEADING, useSave, useServerState } from "./shared";

type Row = AreaDetail["habits"][number];

export function HabitSection({
  rows,
  color,
  now,
  zone,
}: {
  rows: Row[];
  color: string;
  now: Instant;
  zone: TimeZoneId;
}) {
  const [list, setList] = useServerState(rows);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [deleting, setDeleting] = useState<Habit | null>(null);
  const save = useSave();
  const headingId = useId();

  /** Shows `change` on one row at once; a failed save puts the list back. */
  function apply(
    id: Habit["id"],
    change: (row: Row) => Row | null,
    saving: Promise<{ ok: boolean }>,
  ) {
    const before = list;
    setList(list.flatMap((r) => (r.habit.id === id ? (change(r) ?? []) : [r])));
    void save(saving, () => setList(before));
  }
  const edit = (habit: Habit, fields: Partial<Habit>, saving: Promise<{ ok: boolean }>) =>
    apply(
      habit.id,
      (r) => {
        const next = { ...r.habit, ...fields };
        return { ...r, habit: next, cadence: cadenceText(next.cadence) };
      },
      saving,
    );

  if (list.length === 0) return null;
  return (
    <>
      <h3 id={headingId} className={SECTION_HEADING}>
        Habits
      </h3>
      <ul aria-labelledby={headingId}>
        {list.map(({ habit, cadence, planned, checkedToday, squares }) => (
          <li
            key={habit.id}
            className={cn(
              ROW,
              "grid-cols-[minmax(0,1fr)_auto_auto] max-[760px]:grid-cols-[minmax(0,1fr)_auto]",
            )}
          >
            <div className="min-w-0">
              <div className="truncate font-medium">{habit.title}</div>
              <div className="text-[13px] text-muted-foreground">
                {cadence}
                {!habit.active && " · Paused"}
                {planned && ` · Planned ${dayLabel(planned.start, now, zone)}`}
              </div>
            </div>
            <span className="max-[760px]:col-span-full max-[760px]:row-start-2">
              <WeekSquares
                squares={squares}
                color={color}
                label={(met, weeks, thisWeek) =>
                  `Met in ${met} of the last ${weeks} weeks` + (thisWeek ? ", and this week" : "")
                }
              />
            </span>
            <div className="flex items-center gap-1.5">
              {habit.counting !== "events" && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={checkedToday}
                  className="aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
                  onClick={() =>
                    apply(
                      habit.id,
                      (r) => ({ ...r, checkedToday: !r.checkedToday }),
                      toggleCheckoffAction({ habitId: habit.id }),
                    )
                  }
                >
                  Done today
                </Button>
              )}
              <RowMenu
                label={`Options for ${habit.title}`}
                items={[
                  { label: "Edit", onSelect: () => setEditing(habit) },
                  {
                    label: habit.active ? "Pause" : "Resume",
                    onSelect: () =>
                      edit(
                        habit,
                        { active: !habit.active },
                        updateHabitAction({ id: habit.id, active: !habit.active }),
                      ),
                  },
                  { label: "Delete", onSelect: () => setDeleting(habit) },
                ]}
              />
            </div>
          </li>
        ))}
      </ul>
      <HabitDialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        habit={editing}
        onSubmit={(fields: HabitFields) =>
          editing && edit(editing, fields, updateHabitAction({ id: editing.id, ...fields }))
        }
      />
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.title ?? "habit"}?`}
        description="Its squares and check-offs go with it."
        action="Delete habit"
        onConfirm={() =>
          deleting && apply(deleting.id, () => null, deleteHabitAction({ id: deleting.id }))
        }
      />
    </>
  );
}
