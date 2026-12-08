import type { MouseEvent } from "react";
import { useEditor } from "@/components/editor/editor-provider";
import type { LocalDate } from "@/modules/shared/domain";

/** The minute of day under the pointer, never above the first line; `newDraft` rounds and caps it. */
export function slotAt(offsetY: number, timelineStartMinute: number, pxPerMinute = 1): number {
  return timelineStartMinute + Math.max(0, offsetY / pxPerMinute);
}

/**
 * Mouse handlers for a day's timeline background: a click on empty time opens a new event there,
 * or, when an editor is open, only closes it. Keyboard users create with the "New event" button.
 */
export function useEmptyTimeClick(start: number, pxPerMinute: number) {
  const { open, createAt, close } = useEditor();
  return (date: LocalDate) => ({
    // The card's own click-outside close comes after this (Radix defers it to the document's click).
    onClick: (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest("button, a, [data-draft-block]")) return;
      if (open) return close();
      const top = event.currentTarget.getBoundingClientRect().top;
      createAt(date, slotAt(event.clientY - top, start, pxPerMinute), event.currentTarget);
    },
  });
}
