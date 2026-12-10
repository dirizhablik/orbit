import Link from "next/link";
import type { TimeFormat } from "@/components/calendar/format";
import { itemWhen } from "@/components/tasks/format";
import { cn } from "@/lib/utils";
import { hoursText, type AreaListItem, type AreaNote } from "@/modules/insights/domain";
import type { Instant, LifeAreaId, TimeZoneId } from "@/modules/shared/domain";
import { NewAreaButton } from "./area-forms";

type View = { now: Instant; zone: TimeZoneId; timeFormat: TimeFormat };

/** "Practice, 9 days" for what's slipping, else "Grading, Sat 9am" for what's next. */
function noteText(note: NonNullable<AreaNote>, view: View): string {
  if (note.kind === "slipping") return `${note.title}, ${note.days} days`;
  return `${note.title}, ${itemWhen(note.item, view.now, view.zone, view.timeFormat)}`;
}

/** The areas, each linking to its page: dot, name, hours this week, and one short note. */
export function AreaList({
  items,
  currentId,
  ...view
}: View & { items: AreaListItem[]; currentId: LifeAreaId | null }) {
  return (
    <div>
      <ul>
        {items.map(({ area, thisWeek, note }) => {
          const current = area.id === currentId;
          return (
            <li key={area.id}>
              <Link
                href={`/areas/${area.id}`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 rounded-md px-3 py-2.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  // Only wide screens show the open area beside the list.
                  current && "lg:bg-card lg:ring-1 lg:ring-border lg:hover:bg-card",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-2 justify-self-center rounded-full"
                  style={{ background: area.color }}
                />
                <span className="truncate font-medium">{area.name}</span>
                <span className="text-[13px] text-muted-foreground tabular-nums">
                  {hoursText(thisWeek)} this week
                </span>
                {note && (
                  <span className="col-start-2 col-end-4 truncate text-[13px] text-muted-foreground">
                    {noteText(note, view)}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      <NewAreaButton />
    </div>
  );
}
