"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  addChecklistItemAction,
  addPersonAction,
  createHabitAction,
} from "@/app/(app)/areas/actions";
import { Button } from "@/components/ui/button";
import {
  localDateAt,
  type Instant,
  type LifeAreaId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { HabitDialog, ItemDialog, PersonDialog } from "./area-forms";
import { useSave } from "./shared";

const ADDS = [
  { kind: "habit", label: "Add a habit" },
  { kind: "person", label: "Add a person" },
  { kind: "item", label: "Add a checklist item" },
] as const;

/**
 * The quiet add row at the end of an area's page. A saved add shows when the page refreshes,
 * since its row needs the server's numbers (squares, last seen).
 */
export function AddRow({
  areaId,
  now,
  zone,
}: {
  areaId: LifeAreaId;
  now: Instant;
  zone: TimeZoneId;
}) {
  const [open, setOpen] = useState<(typeof ADDS)[number]["kind"] | null>(null);
  const save = useSave();
  const close = () => setOpen(null);
  const add = (saving: Promise<{ ok: boolean }>) => void save(saving, () => {});
  return (
    <>
      <div className="mt-6 flex flex-wrap gap-1.5 border-t pt-3">
        {ADDS.map(({ kind, label }) => (
          <Button
            key={kind}
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => setOpen(kind)}
          >
            <Plus aria-hidden="true" />
            {label}
          </Button>
        ))}
      </div>
      <HabitDialog
        open={open === "habit"}
        onClose={close}
        habit={null}
        onSubmit={(fields) => add(createHabitAction({ lifeAreaId: areaId, ...fields }))}
      />
      <PersonDialog
        open={open === "person"}
        onClose={close}
        person={null}
        today={localDateAt(Date.parse(now), zone)}
        onSubmit={({ name, everyDays }) =>
          add(addPersonAction({ lifeAreaId: areaId, name, everyDays }))
        }
      />
      <ItemDialog
        open={open === "item"}
        onClose={close}
        value={null}
        onSubmit={(text) => add(addChecklistItemAction({ lifeAreaId: areaId, text }))}
      />
    </>
  );
}
