"use client";

import { useTransition } from "react";
import {
  connectCanvasAction,
  type ConnectionActionResult,
} from "@/app/(app)/settings/connections-actions";
import { Button } from "@/components/ui/button";

/**
 * The Canvas Calendar Feed link field. The input is uncontrolled, so React clears it once the
 * action settles: the secret link is never echoed back, not even after a failure.
 */
export function CanvasForm({
  onResult,
  onCancel,
}: {
  onResult: (result: ConnectionActionResult) => void;
  onCancel: () => void;
}) {
  const [pending, start] = useTransition();
  return (
    <form
      action={(formData) => start(async () => onResult(await connectCanvasAction(formData)))}
      className="mt-3 ml-12 flex flex-col gap-2 max-[760px]:ml-0"
    >
      <label htmlFor="canvas-url" className="text-sm font-medium">
        Calendar Feed link
      </label>
      <input
        id="canvas-url"
        name="url"
        type="url"
        required
        // Mounted by a click on Connect, which unmounts that button: keep focus where the user is.
        autoFocus
        autoComplete="off"
        spellCheck={false}
        placeholder="https://"
        aria-describedby="canvas-url-help"
        className="h-8 w-full rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <p id="canvas-url-help" className="text-[13px] text-muted-foreground">
        In Canvas, open Calendar, then Calendar Feed, and copy the link.
      </p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Connect
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
