"use client";

import { useId, useState } from "react";
import { removePersonAction, updatePersonAction } from "@/app/(app)/areas/actions";
import { dayLabel } from "@/components/tasks/format";
import { cn } from "@/lib/utils";
import type { AreaDetail } from "@/modules/insights/domain";
import type { Person } from "@/modules/life-areas/domain";
import { localDateAt, type Instant, type TimeZoneId } from "@/modules/shared/domain";
import { Confirm, PersonDialog } from "./area-forms";
import { ROW, RowMenu, SECTION_HEADING, useSave, useServerState } from "./shared";

type Row = AreaDetail["people"][number];

export function PeopleSection({
  rows,
  now,
  zone,
}: {
  rows: Row[];
  now: Instant;
  zone: TimeZoneId;
}) {
  const [list, setList] = useServerState(rows);
  const [editing, setEditing] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const save = useSave();
  const headingId = useId();

  function apply(
    id: Person["id"],
    change: (row: Row) => Row | null,
    saving: Promise<{ ok: boolean }>,
  ) {
    const before = list;
    setList(list.flatMap((r) => (r.person.id === id ? (change(r) ?? []) : [r])));
    void save(saving, () => setList(before));
  }

  if (list.length === 0) return null;
  return (
    <>
      <h3 id={headingId} className={SECTION_HEADING}>
        People
      </h3>
      <ul aria-labelledby={headingId}>
        {list.map(({ person, meta, planned }) => (
          <li key={person.id} className={cn(ROW, "grid-cols-[minmax(0,1fr)_auto_auto]")}>
            <div className="min-w-0">
              <div className="truncate font-medium">{person.name}</div>
              <div className="text-[13px] text-muted-foreground">{meta}</div>
            </div>
            <span className="text-[13px] whitespace-nowrap text-muted-foreground">
              {planned && `Planned ${dayLabel(planned.start, now, zone)}`}
            </span>
            <RowMenu
              label={`Options for ${person.name}`}
              items={[
                { label: "Edit", onSelect: () => setEditing(person) },
                { label: "Remove", onSelect: () => setRemoving(person) },
              ]}
            />
          </li>
        ))}
      </ul>
      <PersonDialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        person={editing}
        today={localDateAt(Date.parse(now), zone)}
        onSubmit={(fields) =>
          editing &&
          apply(
            editing.id,
            (r) => ({ ...r, person: { ...r.person, ...fields } }),
            updatePersonAction({ id: editing.id, ...fields }),
          )
        }
      />
      <Confirm
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name ?? "person"}?`}
        description="Orbit stops reminding you to see them."
        action="Remove person"
        onConfirm={() =>
          removing && apply(removing.id, () => null, removePersonAction({ id: removing.id }))
        }
      />
    </>
  );
}
