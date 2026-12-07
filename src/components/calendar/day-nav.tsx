import Link from "next/link";
import { cn } from "@/lib/utils";
import { addDays } from "@/modules/events/domain";
import type { LocalDate } from "@/modules/shared/domain";

export const navButtonClass =
  "inline-grid h-8 min-w-8 place-items-center rounded-md border bg-card px-2.5 text-sm hover:bg-muted";

/** ‹ / Today / › as links; "Today" is inert while today is shown. */
export function DayNav({ date, today }: { date: LocalDate; today: LocalDate }) {
  const href = (day: LocalDate) => (day === today ? "/" : `/?date=${day}`);
  return (
    <>
      <Link href={href(addDays(date, -1))} aria-label="Previous day" className={navButtonClass}>
        ‹
      </Link>
      {date === today ? (
        <span aria-disabled="true" className={cn(navButtonClass, "opacity-40 hover:bg-card")}>
          Today
        </span>
      ) : (
        <Link href="/" className={navButtonClass}>
          Today
        </Link>
      )}
      <Link href={href(addDays(date, 1))} aria-label="Next day" className={navButtonClass}>
        ›
      </Link>
    </>
  );
}
