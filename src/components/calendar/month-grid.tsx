"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { bigItems, type CalendarDay } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { LocalDateSchema, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { EventCard } from "@/components/editor/event-card";
import { useEditor, useEditorContext, usePendingDays } from "@/components/editor/editor-provider";
import { CalendarHeader } from "./calendar-header";
import { itemColor } from "./color";
import { EventSheet } from "./event-sheet";
import { formatDayTitle, type TimeFormat } from "./format";
import { ViewToggle, WeekNav } from "./week-nav";
import { WindowNotes } from "./window-notes";

const MAX_ITEMS = 3;

const monthTitle = (month: LocalDate) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    Date.parse(month),
  );
const shiftMonth = (month: LocalDate, by: number) => {
  const [y = NaN, m = NaN] = month.split("-").map(Number);
  return LocalDateSchema.parse(new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10));
};
const weekdayOf = (date: LocalDate) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(Date.parse(date));

/** Month: whole weeks of day cells, each with up to three big items; a day number opens that day. */
export function MonthView({
  month,
  today,
  days: serverDays,
  areas,
  asOf,
  zone,
  timeFormat,
  windowNotes,
}: {
  month: LocalDate;
  today: LocalDate;
  days: readonly CalendarDay[];
  areas: readonly LifeArea[];
  /** When the server read `days` (loadCalendar): saves up to then are in them. */
  asOf: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  windowNotes: { before: LocalDate | null; after: LocalDate | null };
}) {
  useEditorContext(zone, areas);
  const { select, previews } = useEditor();
  const planDays = new Set([
    ...previews.adds.map((p) => p.date),
    ...previews.leaving.map((l) => l.date),
  ]);
  const days = usePendingDays(serverDays, asOf);
  const areaColors = new Map(areas.map((a) => [a.id, a.color]));
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  const monthHref = (first: LocalDate) => `/week?view=month&month=${first.slice(0, 7)}`;
  const thisMonth = month.slice(0, 7);

  return (
    <div className="flex flex-col gap-3">
      <CalendarHeader
        title={monthTitle(month)}
        meta={
          <p className="text-sm text-muted-foreground">
            Exams, deadlines and big events. Open a day for the rest.
          </p>
        }
        nav={
          <>
            <ViewToggle
              view="month"
              weekHref={`/week?start=${month.slice(0, 7) === today.slice(0, 7) ? today : month}`}
              monthHref={monthHref(month)}
            />
            <WeekNav
              unit="month"
              prevHref={monthHref(shiftMonth(month, -1))}
              nextHref={monthHref(shiftMonth(month, 1))}
              currentHref={`/week?view=month`}
              currentLabel="This month"
              showingCurrent={thisMonth === today.slice(0, 7)}
            />
          </>
        }
      />
      <WindowNotes notes={windowNotes} currentYear={Number(today.slice(0, 4))} />
      <div className="grid grid-cols-7 overflow-hidden rounded-[10px] border bg-card">
        {days.slice(0, 7).map((day) => (
          <span
            key={day.date}
            className="px-2.5 py-2 text-[12.5px] font-semibold text-muted-foreground"
          >
            {weekdayOf(day.date)}
          </span>
        ))}
        {days.map((day, i) => {
          const items = bigItems(day);
          const out = day.date.slice(0, 7) !== thisMonth;
          return (
            <div
              key={day.date}
              data-plan-day={planDays.has(day.date) ? "" : undefined}
              className={cn(
                "flex min-h-26 min-w-0 flex-col gap-[3px] border-t p-2",
                planDays.has(day.date) && "bg-foreground/5",
                i % 7 !== 0 && "border-l",
              )}
            >
              <Link
                href={`/?date=${day.date}`}
                className={cn(
                  "mb-0.5 -ml-[7px] self-start rounded-full px-[7px] text-[13px] font-semibold hover:bg-muted",
                  (out || day.date < today) && "text-muted-foreground",
                  day.date === today && "ml-0 bg-foreground text-background hover:bg-foreground",
                )}
              >
                <span className="sr-only">{formatDayTitle(day.date)}</span>
                <span aria-hidden="true">{Number(day.date.slice(8))}</span>
              </Link>
              {items.slice(0, MAX_ITEMS).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={(event) => select(item, event.currentTarget)}
                  className={cn(
                    "flex min-w-0 items-center gap-1.5 rounded text-left text-[12.5px] leading-[1.35] hover:bg-muted",
                    out && "opacity-55",
                    item.overdue && "text-destructive",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 flex-none rounded-full"
                    style={{
                      background: itemColor(item, areaColors),
                    }}
                  />
                  <span className="truncate">{item.title}</span>
                </button>
              ))}
              {items.length > MAX_ITEMS && (
                <span className="text-[12.5px] text-muted-foreground">
                  {items.length - MAX_ITEMS} more
                </span>
              )}
            </div>
          );
        })}
      </div>
      <EventSheet areaNames={areaNames} timeFormat={timeFormat} zone={zone} />
      <EventCard />
    </div>
  );
}
