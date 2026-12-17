"use client";

import { type CSSProperties, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { useEditor } from "@/components/editor/editor-provider";
import { NO_AREA_COLOR } from "./color";
import { clockOfMinute, type TimeFormat } from "./format";
import type { LocalDate } from "@/modules/shared/domain";

/** What a drag shows in flight: minutes of `date`'s column and their "2pm to 3:15pm" label. */
export interface Ghost {
  date: LocalDate;
  start: number;
  end: number;
  label: string;
  /** A block being moved or resized: drawn lifted, in its color, instead of the create outline. */
  lift?: { key: string; title: string; color: string; touch: boolean };
}

export interface DragStore {
  /** Where the dropped block was drawn (the ghost), for the slide into its new place. */
  drop: { key: string; rect: DOMRect } | null;
  clearDrop(): void;
  get(): Ghost | null;
  set(ghost: Ghost | null): void;
  subscribe(listener: () => void): () => void;
}

/** Drag state outside React state, so a pointer move re-renders only the ghosts, not the grid. */
export function createDragStore(): DragStore {
  let ghost: Ghost | null = null;
  const listeners = new Set<() => void>();
  return {
    drop: null,
    clearDrop() {
      this.drop = null;
    },
    get: () => ghost,
    set(next) {
      ghost = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const none = () => null;

/** Where minutes `start`..`end` sit in a column whose first minute is `timelineStart`. */
const boxOf = (start: number, end: number, timelineStart: number, pxPerMinute: number) => ({
  top: `${(start - timelineStart) * pxPerMinute}px`,
  height: `${(end - start) * pxPerMinute}px`,
});

/** The outline of the range being dragged, drawn in its own day's column. */
export function DragGhost({
  store,
  date,
  timelineStart,
  pxPerMinute,
  compact = false,
}: {
  store: DragStore;
  date: LocalDate;
  timelineStart: number;
  pxPerMinute: number;
  compact?: boolean;
}) {
  const ghost = useSyncExternalStore(store.subscribe, store.get, none);
  if (ghost?.date !== date) return null;
  const { lift } = ghost;
  return (
    <div
      data-drag-ghost=""
      className={cn(
        "pointer-events-none absolute truncate text-xs tabular-nums",
        compact ? "inset-x-[3px]" : "inset-x-0",
        lift
          ? "z-20 rounded-md px-2 py-0.5 event-tint shadow-[0_10px_24px_rgba(26,29,36,.18)]"
          : "z-[4] rounded-sm border-[1.5px] border-foreground bg-foreground/7 px-2 py-0.5",
        lift?.touch && "scale-[1.02]",
      )}
      style={
        {
          "--c": lift?.color,
          ...boxOf(ghost.start, ghost.end, timelineStart, pxPerMinute),
        } as CSSProperties
      }
    >
      {lift && <span className="mr-1.5 font-medium">{lift.title || "(No title)"}</span>}
      {ghost.label}
    </div>
  );
}

/**
 * Where the add bar's typed task would go, and an open Ask Orbit answer's proposed blocks: dashed
 * blocks in `date`'s column, above the others.
 */
export function AddGhost({
  date,
  timelineStart,
  pxPerMinute,
  timeFormat,
  areaColors,
  compact = false,
}: {
  date: LocalDate;
  timelineStart: number;
  pxPerMinute: number;
  timeFormat: TimeFormat;
  areaColors: ReadonlyMap<string, string>;
  compact?: boolean;
}) {
  const { proposal, previews } = useEditor();
  const shown = [...(proposal ? [proposal] : []), ...previews].filter((p) => p.date === date);
  return shown.map((ghost, i) => (
    <div
      key={i}
      data-add-ghost=""
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-[5] truncate rounded-md border-[1.5px] border-dashed px-2 py-0.5 text-xs tabular-nums",
        compact ? "inset-x-[3px]" : "inset-x-0",
      )}
      style={
        {
          "--c": (ghost.lifeAreaId && areaColors.get(ghost.lifeAreaId)) || NO_AREA_COLOR,
          borderColor: "var(--c)",
          background: "color-mix(in srgb, var(--c) 12%, transparent)",
          color: "color-mix(in srgb, var(--c) 35%, #111)",
          ...boxOf(ghost.start, ghost.end, timelineStart, pxPerMinute),
        } as CSSProperties
      }
    >
      <span className="mr-1.5 font-medium">{ghost.title}</span>
      {clockOfMinute(ghost.start, timeFormat)} to {clockOfMinute(ghost.end, timeFormat)}
    </div>
  ));
}
