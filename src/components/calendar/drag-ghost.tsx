"use client";

import { type CSSProperties, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { useEditor, type AddProposal } from "@/components/editor/editor-provider";
import { NO_AREA_COLOR } from "./color";
import { clockOfMinute, type TimeFormat } from "./format";
import { layoutDayWithGhosts, type CalendarDay } from "@/modules/events/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";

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

/** The add bar's proposal and an open Ask answer's new blocks, in that order. */
export function useGhosts(): AddProposal[] {
  const { proposal, previews } = useEditor();
  return [...(proposal ? [proposal] : []), ...previews.adds];
}

/** A ghost with its lane in the column (fractions of its width), from `layoutDayWithGhosts`. */
export type PlacedProposal = AddProposal & { left: number; width: number };

/** Lays out a day's items with the ghosts on it: the blocks, and the ghosts placed beside them. */
export function layoutWithGhosts(
  day: CalendarDay,
  zone: TimeZoneId,
  ghosts: readonly AddProposal[],
) {
  const onDay = ghosts.filter((g) => g.date === day.date);
  const laid = layoutDayWithGhosts(
    day,
    zone,
    onDay.map((g, i) => ({ key: `${i}`, startMinute: g.start, endMinute: g.end })),
  );
  return {
    blocks: laid.blocks,
    ghosts: laid.ghosts.map((g) => ({ ...onDay[Number(g.key)]!, left: g.left, width: g.width })),
  };
}

/** Dashed blocks in a day's column, above the others: the add bar's task, an answer's blocks. */
export function AddGhost({
  ghosts,
  timelineStart,
  pxPerMinute,
  timeFormat,
  areaColors,
  compact = false,
}: {
  ghosts: readonly PlacedProposal[];
  timelineStart: number;
  pxPerMinute: number;
  timeFormat: TimeFormat;
  areaColors: ReadonlyMap<string, string>;
  compact?: boolean;
}) {
  const pad = compact ? 3 : 0;
  return ghosts.map((ghost, i) => (
    <div
      key={i}
      data-add-ghost=""
      data-preview=""
      aria-hidden="true"
      className="pointer-events-none absolute z-[5] truncate rounded-md border-[1.5px] border-dashed px-2 py-0.5 text-xs tabular-nums"
      style={
        {
          "--c": (ghost.lifeAreaId && areaColors.get(ghost.lifeAreaId)) || NO_AREA_COLOR,
          borderColor: "var(--c)",
          background: "color-mix(in srgb, var(--c) 12%, transparent)",
          color: "color-mix(in srgb, var(--c) 35%, #111)",
          left: `calc(${pad}px + (100% - ${2 * pad}px) * ${ghost.left})`,
          width: `calc((100% - ${2 * pad}px) * ${ghost.width})`,
          ...boxOf(ghost.start, ghost.end, timelineStart, pxPerMinute),
        } as CSSProperties
      }
    >
      <span className="mr-1.5 font-medium">{ghost.title}</span>
      {clockOfMinute(ghost.start, timeFormat)} to {clockOfMinute(ghost.end, timeFormat)}
      {ghost.movedFrom && <span className="ml-1.5">moved from {ghost.movedFrom}</span>}
    </div>
  ));
}
