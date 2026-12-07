import Link from "next/link";
import { cn } from "@/lib/utils";
import { navButtonClass } from "./day-nav";

/** Week | Month as links, the current one inked. */
export function ViewToggle({
  view,
  weekHref,
  monthHref,
}: {
  view: "week" | "month";
  weekHref: string;
  monthHref: string;
}) {
  const option = (label: string, href: string, current: boolean) => (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "grid h-[26px] place-items-center rounded px-2.5 text-[13.5px] text-muted-foreground",
        current && "bg-foreground text-background",
      )}
    >
      {label}
    </Link>
  );
  return (
    <div className="mr-1.5 flex h-8 items-center gap-0.5 rounded-md border bg-card p-0.5">
      {option("Week", weekHref, view === "week")}
      {option("Month", monthHref, view === "month")}
    </div>
  );
}

/** ‹ / This week / › (or This month) as links; the middle one is inert while it is shown. */
export function WeekNav({
  prevHref,
  nextHref,
  currentHref,
  currentLabel,
  showingCurrent,
  unit,
}: {
  prevHref: string;
  nextHref: string;
  currentHref: string;
  currentLabel: string;
  showingCurrent: boolean;
  unit: "week" | "month";
}) {
  return (
    <>
      <Link href={prevHref} aria-label={`Previous ${unit}`} className={navButtonClass}>
        ‹
      </Link>
      {showingCurrent ? (
        <span aria-disabled="true" className={cn(navButtonClass, "opacity-40 hover:bg-card")}>
          {currentLabel}
        </span>
      ) : (
        <Link href={currentHref} className={navButtonClass}>
          {currentLabel}
        </Link>
      )}
      <Link href={nextHref} aria-label={`Next ${unit}`} className={navButtonClass}>
        ›
      </Link>
    </>
  );
}
