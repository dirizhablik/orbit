"use client";

import { X } from "lucide-react";
import { useSelection } from "./calendar-selection";
import { EventPanel } from "./event-panel";
import type { TimeFormat } from "./format";

/** The open block's panel in a card, with a close button; nothing when no block is open. */
export function SelectedEventPanel({
  areaNames,
  timeFormat,
  zone,
}: {
  areaNames: ReadonlyMap<string, string>;
  timeFormat: TimeFormat;
  zone: string;
}) {
  const { selected, clear } = useSelection();
  if (!selected) return null;
  return (
    <section
      aria-label="Event details"
      className="relative rounded-[10px] border bg-card px-6 py-5"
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
