"use client";

import { Popover } from "radix-ui";
import { useEditor } from "./editor-provider";
import { EventForm } from "./event-form";

/**
 * The floating editor beside the block that opened it, flipping near an edge. Every way out
 * saves: Escape, a click outside, opening another event (the provider handles the rest).
 */
export function EventCard() {
  const { open, close } = useEditor();
  if (open?.mode !== "card") return null;
  // A new event's card sits beside its draft block, which only renders after the click that made it.
  const anchor = {
    getBoundingClientRect: () =>
      (
        (open.isNew && document.querySelector("[data-draft-block]")) ||
        open.from
      ).getBoundingClientRect(),
  };
  return (
    // A card per item: a click outside one card that opens another must close only the first.
    <Popover.Root key={open.item.key} open>
      <Popover.Anchor virtualRef={{ current: anchor }} />
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label="Edit event"
          onEscapeKeyDown={() => close(open)}
          // Radix reports a click outside after the click itself, so it may come after the next open.
          onInteractOutside={() => close(open)}
          className="z-40 max-h-(--radix-popover-content-available-height) w-[340px] overflow-y-auto rounded-[10px] border bg-card p-4 shadow-[0_12px_32px_rgba(26,29,36,.14)] outline-none"
        >
          <EventForm variant="card" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
