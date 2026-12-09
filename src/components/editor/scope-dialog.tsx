"use client";

import { useRef } from "react";
import type { Scope } from "@/modules/events/domain";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface ScopeAsk {
  kind: "change" | "delete";
  /** The series' first occurrence: This and following is All events there. */
  first: boolean;
  /** A change only the series can take (the All day switch): no This event. */
  seriesOnly: boolean;
}

const CHOICES: { scope: Scope; label: string }[] = [
  { scope: "this", label: "This event" },
  { scope: "following", label: "This and following events" },
  { scope: "all", label: "All events" },
];

/** Asks which events of a repeating series a change or delete applies to. Open while `ask` is set. */
export function ScopeDialog({
  ask,
  onChoose,
  onCancel,
}: {
  ask: ScopeAsk | null;
  onChoose(scope: Scope): void;
  onCancel(): void;
}) {
  const firstChoice = useRef<HTMLButtonElement>(null);
  const chosen = useRef(false);
  const choices = CHOICES.filter(
    ({ scope }) => !(ask?.first && scope === "following") && !(ask?.seriesOnly && scope === "this"),
  );
  return (
    // Escape and Cancel close it; a choice closes it through `ask`.
    <AlertDialog open={ask !== null} onOpenChange={(open) => open || onCancel()}>
      <AlertDialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault(); // Radix would focus Cancel
          chosen.current = false;
          firstChoice.current?.focus();
        }}
        // After a choice the card it came from is gone: the caller moves focus. Cancel returns it.
        onCloseAutoFocus={(e) => chosen.current && e.preventDefault()}
      >
        <AlertDialogTitle>
          {ask?.kind === "delete" ? "Delete repeating event" : "Change repeating event"}
        </AlertDialogTitle>
        <div className="mt-4 flex flex-col gap-2">
          {choices.map(({ scope, label }, i) => (
            <Button
              key={scope}
              ref={i === 0 ? firstChoice : undefined}
              variant="outline"
              size="lg"
              className="justify-start"
              onClick={() => {
                chosen.current = true;
                onChoose(scope);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
