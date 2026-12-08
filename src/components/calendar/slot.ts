import type { MouseEvent } from "react";
import { useEditor } from "@/components/editor/editor-provider";
import type { LocalDate } from "@/modules/shared/domain";

const LAST_START = 23 * 60;

/** The minute of day under the pointer, floored to the half hour and capped at 23:00. */
export function slotAt(offsetY: number, timelineStartMinute: number, pxPerMinute = 1): number {
  const minute = timelineStartMinute + offsetY / pxPerMinute;
  return Math.min(Math.floor(minute / 30) * 30, LAST_START);
}

/**
 * Mouse handlers for a day's timeline background: a click on empty time opens a new event there,
 * or, when an editor is open, only closes it. Keyboard users create with the "Add" bar.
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
