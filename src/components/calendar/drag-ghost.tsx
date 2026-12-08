"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import type { LocalDate } from "@/modules/shared/domain";

/** What a drag shows in flight: minutes of `date`'s column and their "2pm to 3:15pm" label. */
export interface Ghost {
  date: LocalDate;
  start: number;
  end: number;
  label: string;
}

export interface DragStore {
  get(): Ghost | null;
  set(ghost: Ghost | null): void;
  subscribe(listener: () => void): () => void;
}

/** Drag state outside React state, so a pointer move re-renders only the ghosts, not the grid. */
export function createDragStore(): DragStore {
  let ghost: Ghost | null = null;
  const listeners = new Set<() => void>();
  return {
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
  return (
    <div
      data-drag-ghost=""
      className={cn(
        "pointer-events-none absolute z-[4] truncate rounded-sm border-[1.5px] border-foreground bg-foreground/7 px-2 py-0.5 text-xs tabular-nums",
        compact ? "inset-x-[3px]" : "inset-x-0",
      )}
      style={{
        top: `${(ghost.start - timelineStart) * pxPerMinute}px`,
        height: `${(ghost.end - ghost.start) * pxPerMinute}px`,
      }}
    >
      {ghost.label}
    </div>
  );
}
