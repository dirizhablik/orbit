"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { archiveAreaAction, updateAreaAction } from "@/app/(app)/areas/actions";
import type { TimeFormat } from "@/components/calendar/format";
import { itemWhen } from "@/components/tasks/format";
import { hoursText, type AreaDetail as Detail } from "@/modules/insights/domain";
import type { Instant, TimeZoneId } from "@/modules/shared/domain";
import { AddRow } from "./add-row";
import { AreaDialog, Confirm } from "./area-forms";
import { ChecklistSection } from "./checklist-section";
import { HabitSection } from "./habit-section";
import { PeopleSection } from "./people-section";
import { RowMenu, SECTION_HEADING, useSave, useServerState } from "./shared";
import { TrackCard } from "./track-card";

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0 rounded-md border px-3 py-2.5">
      <b className="block truncate text-[17px] font-semibold tabular-nums">{value}</b>
      <span className="block truncate text-[12.5px] text-muted-foreground">{label}</span>
    </div>
  );
}

/**
 * One area's page: name, Orbit's status line, three stats, "Track it?", Coming up, then Habits,
 * People and Checklist when they have something, and the add row.
 */
export function AreaDetail({
  detail,
  now,
  zone,
  timeFormat,
}: {
  detail: Detail;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
}) {
  const [area, setArea] = useServerState(detail.area);
  const [dialog, setDialog] = useState<"rename" | "color" | "archive" | null>(null);
  const save = useSave();
  const router = useRouter();
  const comingUpId = useId();
  const countsId = useId();
  const { status, third, comingUp, track } = detail;
  const close = () => setDialog(null);

  function change(fields: { name?: string; color?: string; counts?: boolean }) {
    const before = area;
    setArea({ ...area, ...fields });
    void save(updateAreaAction({ id: area.id, ...fields }), () => setArea(before));
  }

  return (
    <section
      aria-label={area.name}
      className="rounded-[10px] border bg-card px-6 py-[22px] max-[760px]:px-4"
    >
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2.5 text-[22px] font-semibold tracking-[-0.01em]">
          <span
            aria-hidden="true"
            className="size-2.5 flex-none rounded-full"
            style={{ background: area.color }}
          />
          <span className="truncate">{area.name}</span>
        </h2>
        <RowMenu
          label="Area options"
          items={[
            { label: "Rename", onSelect: () => setDialog("rename") },
            { label: "Color", onSelect: () => setDialog("color") },
            { label: "Archive area", onSelect: () => setDialog("archive") },
          ]}
        />
      </div>

      <label className="mb-3.5 flex items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-labelledby={`${countsId}-label`}
          aria-describedby={`${countsId}-hint`}
          checked={area.counts}
          onChange={(e) => change({ counts: e.target.checked })}
          className="mt-0.5 size-4"
        />
        <span>
          <b id={`${countsId}-label`} className="font-semibold">
            Count toward my day
          </b>
          <span id={`${countsId}-hint`} className="block text-[12.5px] text-muted-foreground">
            Off: its events still show and keep their time, but don&apos;t fill your day or Me.
          </span>
        </span>
      </label>

      {status && (
        <p className="rounded-md bg-background px-3 py-2.5 text-sm">
          <b className="font-semibold">Orbit:</b> {status}
        </p>
      )}
      <div className="mt-3.5 grid grid-cols-3 gap-2.5 max-[760px]:grid-cols-2">
        <Stat value={hoursText(detail.thisWeek)} label="this week" />
        <Stat value={hoursText(detail.average)} label="weekly average" />
        {third?.kind === "slipping" && (
          <Stat
            value={`${third.days} days`}
            label={`${third.never ? "without" : "since"} ${third.title}`}
          />
        )}
        {third?.kind === "next" && (
          <Stat value={itemWhen(third.item, now, zone, timeFormat)} label={third.title} />
        )}
      </div>
      {track && <TrackCard areaId={area.id} track={track} />}

      <h3 id={comingUpId} className={SECTION_HEADING}>
        Coming up
      </h3>
      {comingUp.length ? (
        <ul aria-labelledby={comingUpId}>
          {comingUp.map((item) => (
            <li
              key={item.key}
              className="grid grid-cols-[110px_minmax(0,1fr)] gap-2.5 border-b px-0.5 py-[9px] text-sm last:border-b-0"
            >
              <span className="text-muted-foreground tabular-nums">
                {itemWhen(item, now, zone, timeFormat)}
              </span>
              <span className="truncate">{item.title}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-1 py-2.5 text-sm text-muted-foreground">Nothing planned.</p>
      )}

      <HabitSection rows={detail.habits} color={area.color} now={now} zone={zone} />
      <PeopleSection rows={detail.people} now={now} zone={zone} />
      <ChecklistSection areaId={area.id} items={detail.checklist} />
      <AddRow areaId={area.id} now={now} zone={zone} />

      <AreaDialog
        open={dialog === "rename"}
        onClose={close}
        title="Rename"
        name={area.name}
        onSubmit={change}
      />
      <AreaDialog
        open={dialog === "color"}
        onClose={close}
        title="Color"
        color={area.color}
        onSubmit={change}
      />
      <Confirm
        open={dialog === "archive"}
        onClose={close}
        title={`Archive ${area.name}?`}
        description="It leaves your areas and Today. Its past hours stay in Me."
        action="Archive area"
        onConfirm={() =>
          void save(archiveAreaAction({ id: area.id }), () => {}).then(
            (ok) => ok && router.push("/areas"),
          )
        }
      />
    </section>
  );
}
