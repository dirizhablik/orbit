"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSelection } from "./calendar-selection";
import { EventPanel } from "./event-panel";
import type { TimeFormat } from "./format";

/** The open block's panel in a card, with a close button; nothing when no block is open. */
export function SelectedEventPanel({
  areaNames,
  timeFormat,
  zone,
  className,
}: {
  areaNames: ReadonlyMap<string, string>;
  timeFormat: TimeFormat;
  zone: string;
  className?: string;
}) {
  const { selected, clear } = useSelection();
  const panel = useRef<HTMLElement>(null);
  // Focus moves into the panel (and it scrolls into view on a one-column phone layout).
  useEffect(() => {
    if (!selected) return;
    panel.current?.focus();
    panel.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  if (!selected) return null;
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Event details"
      className={cn("relative rounded-[10px] border bg-card px-6 py-5 outline-none", className)}
    >
      <button
        type="button"
        onClick={clear}
        aria-label="Close"
        className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground hover:bg-muted"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      <EventPanel
        item={selected}
        areaName={selected.lifeAreaId ? (areaNames.get(selected.lifeAreaId) ?? null) : null}
        timeFormat={timeFormat}
        zone={zone}
      />
    </section>
  );
}
