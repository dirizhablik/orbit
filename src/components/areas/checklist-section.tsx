"use client";

import { useId, useState } from "react";
import {
  clearDoneAction,
  removeChecklistItemAction,
  reorderChecklistAction,
  updateChecklistItemAction,
} from "@/app/(app)/areas/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ChecklistItem } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import { ItemDialog } from "./area-forms";
import { ROW, RowMenu, SECTION_HEADING, useSave, useServerState } from "./shared";

export function ChecklistSection({
  areaId,
  items,
}: {
  areaId: LifeAreaId;
  items: ChecklistItem[];
}) {
  const [list, setList] = useServerState(items);
  const [editing, setEditing] = useState<ChecklistItem | null>(null);
  const save = useSave();
  const headingId = useId();

  /** Shows `next` at once; a failed save puts the list back. */
  function show(next: ChecklistItem[], saving: Promise<{ ok: boolean }>) {
    const before = list;
    setList(next);
    void save(saving, () => setList(before));
  }
  const patch = (id: ChecklistItem["id"], fields: Partial<ChecklistItem>) =>
    list.map((i) => (i.id === id ? { ...i, ...fields } : i));
  function move(index: number, by: -1 | 1) {
    const next = [...list];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    show(next, reorderChecklistAction({ areaId, ids: next.map((i) => i.id) }));
  }

  if (list.length === 0) return null;
  return (
    <>
      <div className="flex items-end justify-between gap-3">
        <h3 id={headingId} className={SECTION_HEADING}>
          Checklist
        </h3>
        {list.some((i) => i.done) && (
          <Button
            variant="ghost"
            size="sm"
            className="mb-0.5 text-muted-foreground"
            onClick={() =>
              show(
                list.filter((i) => !i.done),
                clearDoneAction({ areaId }),
              )
            }
          >
            Clear done
          </Button>
        )}
      </div>
      <ul aria-labelledby={headingId}>
        {list.map((item, index) => (
          <li key={item.id} className={cn(ROW, "grid-cols-[22px_minmax(0,1fr)_auto]")}>
            <button
              type="button"
              role="checkbox"
              aria-checked={item.done}
              aria-label={item.text}
              onClick={() =>
                show(
                  patch(item.id, { done: !item.done }),
                  updateChecklistItemAction({ id: item.id, done: !item.done }),
                )
              }
              className="grid size-[18px] place-items-center rounded-full border-[1.5px] border-faint outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground aria-checked:bg-foreground"
            >
              {item.done && (
                <span
                  aria-hidden="true"
                  className="h-1 w-2 -translate-y-px -rotate-45 border-b-2 border-l-2 border-background"
                />
              )}
            </button>
            <span className={cn("min-w-0 break-words", item.done && "text-faint line-through")}>
              {item.text}
            </span>
            <RowMenu
              label={`Options for ${item.text}`}
              items={[
                { label: "Move up", disabled: index === 0, onSelect: () => move(index, -1) },
                {
                  label: "Move down",
                  disabled: index === list.length - 1,
                  onSelect: () => move(index, 1),
                },
                { label: "Edit", onSelect: () => setEditing(item) },
                {
                  label: "Delete",
                  onSelect: () =>
                    show(
                      list.filter((i) => i.id !== item.id),
                      removeChecklistItemAction({ id: item.id }),
                    ),
                },
              ]}
            />
          </li>
        ))}
      </ul>
      <ItemDialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        value={editing?.text ?? ""}
        onSubmit={(text) =>
          editing &&
          show(patch(editing.id, { text }), updateChecklistItemAction({ id: editing.id, text }))
        }
      />
    </>
  );
}
