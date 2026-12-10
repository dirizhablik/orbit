"use client";

import { useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { useEditor } from "@/components/editor/editor-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const SECTION_HEADING = "mt-6 mb-1 text-[13px] font-semibold text-muted-foreground";
export const ROW = "grid items-center gap-2.5 border-b px-0.5 py-2.5 text-sm last:border-b-0";

/** Local state that starts from the server's value and starts over whenever the server sends a new one. */
export function useServerState<T>(server: T) {
  const [value, setValue] = useState(server);
  const [seen, setSeen] = useState(server);
  if (seen !== server) {
    setSeen(server);
    setValue(server);
  }
  return [value, setValue] as const;
}

/** Awaits a save already shown on screen; a failure runs `revert` and shows the error toast. */
export function useSave() {
  const { notify } = useEditor();
  return async (save: Promise<{ ok: boolean }>, revert: () => void): Promise<boolean> => {
    const { ok } = await save.catch(() => ({ ok: false }));
    if (!ok) {
      revert();
      notify("Couldn't save");
    }
    return ok;
  };
}

/**
 * A row's "…" menu. A chosen item runs once the menu has closed and focus is back on "…", so a
 * dialog it opens returns focus there.
 */
export function RowMenu({
  label,
  items,
}: {
  label: string;
  items: Array<{ label: string; onSelect(): void; disabled?: boolean }>;
}) {
  const chosen = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted"
        >
          <Ellipsis aria-hidden="true" className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={() => {
          chosen.current?.();
          chosen.current = null;
        }}
      >
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            disabled={item.disabled}
            onSelect={() => {
              chosen.current = item.onSelect;
            }}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
