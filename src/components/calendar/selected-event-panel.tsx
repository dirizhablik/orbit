"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEditor } from "@/components/editor/editor-provider";
import { EventPanel } from "./event-panel";
import type { TimeFormat } from "./format";

/** The open item's panel in a card, with a close button; nothing unless the editor is a panel. */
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
  const { open, close } = useEditor();
  const selected = open?.mode === "panel" ? open.item : null;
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
        onClick={() => close()}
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
