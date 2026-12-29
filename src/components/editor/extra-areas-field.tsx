"use client";

import { useRef } from "react";
import { Plus, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { LifeAreaId } from "@/modules/shared/domain";

const Dot = ({ color }: { color: string }) => (
  <span
    aria-hidden="true"
    className="size-2 flex-none rounded-full"
    style={{ background: color }}
  />
);

/** "Also counts for": a chip per extra area, and "+ Add" for the active areas not yet chosen. */
export function ExtraAreasField({
  areas,
  main,
  value,
  onChange,
  labelId,
}: {
  areas: readonly LifeArea[];
  main: LifeAreaId;
  value: readonly LifeAreaId[];
  onChange(next: LifeAreaId[]): void;
  labelId: string;
}) {
  // Removing a chip or the last area to add takes away the focused button: focus moves to a
  // neighbouring control, else the row (which shows a ring).
  const row = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const chosen = areas.filter((a) => value.includes(a.id));
  const offered = areas.filter(
    (a) => a.archivedAt === null && a.id !== main && !value.includes(a.id),
  );
  return (
    <div
      ref={row}
      role="group"
      aria-labelledby={labelId}
      tabIndex={-1}
      className="flex min-w-0 flex-wrap items-center gap-1.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {chosen.map((area) => (
        <span
          key={area.id}
          className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border bg-card pr-0.5 pl-2 text-[13px]"
        >
          <Dot color={area.color} />
          <span className="truncate">{area.name}</span>
          <button
            type="button"
            aria-label={`Remove ${area.name}`}
            data-remove=""
            onClick={(e) => {
              const all = [...row.current!.querySelectorAll<HTMLElement>("[data-remove]")];
              const i = all.indexOf(e.currentTarget);
              onChange(value.filter((id) => id !== area.id));
              (all[i + 1] ?? all[i - 1] ?? add.current ?? row.current)?.focus();
            }}
            className="grid size-5 flex-none place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      <DropdownMenu>
        {offered.length > 0 && (
          <DropdownMenuTrigger asChild>
            <button
              ref={add}
              type="button"
              aria-label="Add an area this also counts for"
              className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed px-2 text-[13px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted"
            >
              <Plus className="size-3" aria-hidden="true" />
              Add
            </button>
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent
          onCloseAutoFocus={(e) => {
            if (add.current) return;
            e.preventDefault();
            row.current?.focus();
          }}
        >
          {offered.map((area) => (
            <DropdownMenuItem key={area.id} onSelect={() => onChange([...value, area.id])}>
              <Dot color={area.color} />
              {area.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
