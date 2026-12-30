"use client";

import { useId, useState } from "react";
import type { answerAreaAction } from "@/app/(app)/event-action";
import type { dismissNoticeAction } from "@/app/(app)/notice-action";
import { useSave } from "@/components/areas/shared";
import { answerNames, sortedText } from "@/components/editor/area-answer";
import { useEditor } from "@/components/editor/editor-provider";
import { WHICH_AREA_NOTICE, type UnsureRow } from "@/modules/area-guess/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { EventId, LifeAreaId, LocalDate } from "@/modules/shared/domain";
import { NO_AREA_COLOR } from "./color";

// As Slipping's row buttons.
const button =
  "rounded-md border bg-card px-2.5 py-1 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

/**
 * "Which area?": events Orbit guessed but isn't sure about (loadUnsure), answered in one tap: the
 * guess, another area ("Other"), or ✕ for no area. An answered row hides at once and stays hidden;
 * a failed save brings it back. Shows 3 at a time and how many are left; "Not now" hides it for today.
 */
export function WhichArea({
  rows,
  areas,
  answer,
  today,
  dismiss,
}: {
  rows: readonly UnsureRow[];
  areas: readonly LifeArea[];
  answer: typeof answerAreaAction;
  today: LocalDate;
  dismiss: typeof dismissNoticeAction;
}) {
  const { notify } = useEditor();
  const save = useSave();
  const headingId = useId();
  const [hidden, setHidden] = useState<ReadonlySet<EventId>>(new Set());
  const [picking, setPicking] = useState<EventId | null>(null);
  const [snoozed, setSnoozed] = useState(false);
  const left = rows.filter((r) => !hidden.has(r.eventId));
  if (snoozed || left.length === 0) return null;
  const shown = left.slice(0, 3);
  const active = areas.filter((a) => a.archivedAt === null);

  function sort(
    row: UnsureRow,
    lifeAreaId: LifeAreaId | null,
    alsoLifeAreaIds: readonly LifeAreaId[],
  ) {
    setHidden((prev) => new Set(prev).add(row.eventId));
    const names = answerNames(areas, [lifeAreaId, ...alsoLifeAreaIds]);
    const unhide = () =>
      setHidden((prev) => {
        const next = new Set(prev);
        next.delete(row.eventId);
        return next;
      });
    void save(answer({ eventId: row.eventId, lifeAreaId, alsoLifeAreaIds }), unhide).then((ok) => {
      if (ok && names) notify(sortedText(row.title, names));
    });
  }

  function notNow() {
    setSnoozed(true);
    void save(dismiss({ id: WHICH_AREA_NOTICE, date: today }), () => setSnoozed(false));
  }

  return (
    <section aria-labelledby={headingId}>
      <div className="mb-2.5 flex items-center gap-2">
        <h2 id={headingId} className="text-[13px] font-semibold text-muted-foreground">
          Which area?
        </h2>
        <span className="text-[13px] text-muted-foreground">{left.length} left</span>
        <button
          type="button"
          className="ml-auto rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={notNow}
        >
          Not now
        </button>
      </div>
      <ul>
        {shown.map((row) => (
          <li
            key={row.eventId}
            className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 border-b px-0.5 py-2.5 last:border-b-0"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="size-2 flex-none rounded-full"
                style={{
                  background: areas.find((a) => a.id === row.guessAreaId)?.color ?? NO_AREA_COLOR,
                }}
              />
              <span data-title className="truncate">
                {row.title}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Leave ${row.title} unsorted`}
              className="rounded-sm text-base leading-none text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => sort(row, null, [])}
            >
              ✕
            </button>
            <div className="col-span-full mt-0.5 flex flex-wrap gap-2">
              <button
                type="button"
                className={button}
                onClick={() => sort(row, row.guessAreaId, row.guessAlsoIds)}
              >
                {answerNames(areas, [row.guessAreaId, ...row.guessAlsoIds])}?
              </button>
              {picking === row.eventId ? (
                <select
                  aria-label={`Area for ${row.title}`}
                  autoFocus
                  defaultValue=""
                  className="h-7 min-w-0 rounded-md border bg-card px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={(e) => sort(row, e.target.value as LifeAreaId, [])}
                >
                  <option value="" disabled>
                    Choose an area
                  </option>
                  {active.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              ) : (
                <button type="button" className={button} onClick={() => setPicking(row.eventId)}>
                  Other
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
