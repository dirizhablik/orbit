"use client";

import { Popover } from "radix-ui";
import { useEditor } from "@/components/editor/editor-provider";
import { mealLabel, type PlacedMeal } from "./basic-blocks";
import type { LocalDate } from "@/modules/shared/domain";

const button =
  "rounded-md border px-2.5 py-1 text-sm font-medium hover:bg-muted aria-pressed:bg-muted";

/**
 * The small card a tapped meal opens, beside it: "Ate it", "Skipped", and "Back to Orbit's time"
 * once the student has moved it. Each saves through the editor with Undo; past days too.
 */
export function MealCard({
  meal,
  date,
  from,
  onClose,
}: {
  meal: PlacedMeal;
  date: LocalDate;
  from: HTMLElement;
  onClose(): void;
}) {
  const editor = useEditor();
  const label = mealLabel(meal);
  const input = { date, meal: meal.name };
  // No trigger to restore focus to: the meal block gets it back.
  const close = () => {
    onClose();
    from.focus();
  };
  const act = (action: "eat" | "skip" | "reset", text: string) => {
    close();
    editor.meal(action, input, text);
  };
  return (
    <Popover.Root open>
      <Popover.Anchor virtualRef={{ current: from }} />
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label={label}
          onEscapeKeyDown={close}
          onInteractOutside={onClose}
          className="z-40 flex flex-wrap gap-2 rounded-[10px] border bg-card p-3 shadow-[0_12px_32px_rgba(26,29,36,.14)] outline-none"
        >
          <button type="button" className={button} onClick={() => act("eat", `${label} eaten`)}>
            Ate it
          </button>
          <button
            type="button"
            aria-pressed={meal.skipped}
            className={button}
            onClick={() => act("skip", `${label} skipped`)}
          >
            Skipped
          </button>
          {meal.pinned && (
            <button
              type="button"
              className={button}
              onClick={() => act("reset", `${label} back to Orbit's time`)}
            >
              Back to Orbit&apos;s time
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
