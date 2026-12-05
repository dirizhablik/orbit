"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import {
  saveCalendarSourcesAction,
  type ConnectionActionResult,
} from "@/app/(app)/settings/connections-actions";
import { Button } from "@/components/ui/button";
import type { ConnectionView } from "@/modules/integrations/application/views";
import type { LifeAreaId } from "@/modules/shared/domain";

const noop = () => () => {};

/** One row per Google calendar: include it or not, and the area its events land in. */
export function CalendarPicker({
  sources,
  areas,
  onResult,
}: {
  sources: ConnectionView["sources"];
  areas: { id: LifeAreaId; name: string }[];
  onResult: (result: ConnectionActionResult) => void;
}) {
  // It can render on the server (opened by ?picked=google): before hydration Save would do nothing.
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [pending, start] = useTransition();
  const [choices, setChoices] = useState(() =>
    sources.map((s) => ({
      sourceId: s.id,
      included: s.included,
      defaultLifeAreaId: s.defaultLifeAreaId,
    })),
  );
  const change = (index: number, patch: Partial<(typeof choices)[number]>) =>
    setChoices((all) => all.map((c, i) => (i === index ? { ...c, ...patch } : c)));

  return (
    <form
      action={(formData) => start(async () => onResult(await saveCalendarSourcesAction(formData)))}
      className="mt-3 ml-12 max-[760px]:ml-0"
    >
      <input type="hidden" name="sources" value={JSON.stringify(choices)} />
      <ul aria-label="Google calendars" className="rounded-lg border">
        {sources.map((source, i) => (
          <li
            key={source.id}
            className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-t px-3 py-2 text-sm first:border-t-0 max-[760px]:grid-cols-[minmax(0,1fr)_auto]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2.5 flex-none rounded-full bg-faint"
                style={source.color ? { backgroundColor: source.color } : undefined}
              />
              <span className="truncate">{source.name}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={`Include ${source.name}`}
              checked={choices[i]!.included}
              onChange={(e) => change(i, { included: e.target.checked })}
              className="relative h-5 w-9 flex-none cursor-pointer appearance-none rounded-full bg-border transition-colors outline-none after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform checked:bg-foreground checked:after:translate-x-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            <select
              aria-label={`Area for ${source.name}`}
              value={choices[i]!.defaultLifeAreaId ?? ""}
              onChange={(e) =>
                change(i, { defaultLifeAreaId: (e.target.value || null) as LifeAreaId | null })
              }
              className="h-8 max-w-40 rounded-md border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring max-[760px]:col-span-2 max-[760px]:max-w-none"
            >
              <option value="">No area</option>
              {areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      <p className="mt-2 max-w-[62ch] text-[13px] text-muted-foreground">
        If you added your Canvas calendar inside Google, leave it unchecked here and connect Canvas
        below, so items don&apos;t show twice.
      </p>
      <Button type="submit" size="sm" className="mt-3" disabled={!hydrated || pending}>
        Save
      </Button>
    </form>
  );
}
