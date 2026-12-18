"use client";

import { type PointerEvent, useSyncExternalStore } from "react";
import type { SleepBasic } from "@/modules/basics/domain";
import { cn } from "@/lib/utils";
import type { DragStore } from "./drag-ghost";

/** A night (or its piece on this day): muted, no border, under events; tap for the card. */
export function SleepBlock({
  sleep,
  label,
  name,
  top,
  height,
  dragStore,
  compact,
  onOpen,
  onDrag,
}: {
  sleep: SleepBasic;
  label: string;
  name: string;
  top: string;
  height: string;
  dragStore: DragStore;
  compact: boolean;
  onOpen(from: HTMLElement): void;
  onDrag(event: PointerEvent<HTMLElement>): void;
}) {
  const lifted = useSyncExternalStore(
    dragStore.subscribe,
    () => dragStore.get()?.lift?.key === sleep.key,
    () => false,
  );
  return (
    <div
      data-flip-key={sleep.key}
      data-basic={sleep.key}
      style={{ top, height }}
      className={cn(
        "absolute inset-x-0 z-0 select-none [-webkit-touch-callout:none] has-[:focus-visible]:z-[2]",
        lifted && "opacity-40",
      )}
    >
      <button
        type="button"
        aria-label={name}
        onClick={(event) => onOpen(event.currentTarget)}
        onPointerDown={onDrag}
        className={cn(
          "flex size-full items-start overflow-hidden rounded-md bg-muted text-left leading-[1.3] text-muted-foreground hover:brightness-[.98]",
          compact ? "px-1.5 pt-0.5 text-xs" : "px-2.5 pt-1 text-sm",
        )}
      >
        <span className="min-w-0 truncate">{label}</span>
      </button>
    </div>
  );
}
