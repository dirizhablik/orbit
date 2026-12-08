"use client";

import type { TimeFormat } from "./format";
import { SelectedEventPanel } from "./selected-event-panel";

/** The open block's panel as a right-side sheet, for Week where there's no side column. */
export function EventSheet(props: {
  areaNames: ReadonlyMap<string, string>;
  timeFormat: TimeFormat;
  zone: string;
}) {
  return (
    <SelectedEventPanel
      {...props}
      className="fixed inset-y-0 right-0 z-30 w-[min(440px,100%)] overflow-y-auto rounded-none border-y-0 border-r-0 pt-14 shadow-[-16px_0_40px_rgba(26,29,36,.08)]"
    />
  );
}
