"use client";

import Link from "next/link";
import { useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import { DEFAULT_ROUTINE, sleepTarget, type BasicsContext } from "@/modules/basics/domain";
import {
  addDays,
  dayStats,
  offAreas,
  timelineStart,
  weekSentence,
  type CalendarDay,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { canonicalInstant, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { InboxTray } from "@/components/tasks/inbox-tray";
import { DropTargetContext, type DropTarget } from "@/components/tasks/use-list-drag";
import { EventCard } from "@/components/editor/event-card";
import { usePendingDays, useEditorContext } from "@/components/editor/editor-provider";
import { CalendarHeader } from "./calendar-header";
import { NowProvider } from "./use-now";
import { asleepRanges, basicsStart, useWeekBasics } from "./use-basics";
import { EventSheet } from "./event-sheet";
import { formatDuration, formatShortDate, type TimeFormat } from "./format";
import { NewEventButton } from "./new-event-button";
import { WeekGrid } from "./week-grid";
import { ViewToggle, WeekNav } from "./week-nav";
import { WeekTopRow } from "./week-top-row";
import { WindowNotes } from "./window-notes";

const weekdayOf = (date: LocalDate) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(Date.parse(date));

/**
 * Week: seven days as a grid with an all-day and Due row, the Inbox's tray above it (its chips drag
 * onto a day); blocks open the card.
 */
export function WeekView({
  start,
  today,
  now,
  days: serverDays,
  tasks,
  areas,
  asOf,
  zone,
  timeFormat,
  windowNotes,
  basics: basicsContext,
}: {
  start: LocalDate;
  today: LocalDate;
  /** The instant the server rendered with, in epoch ms; the now line starts from it. */
  now: number;
  /** The week's days; a day either side may come too, for the nights at the week's edges. */
  days: readonly CalendarDay[];
  /** loadTaskList: the Inbox's tasks, read at `asOf`. */
  tasks: { needsTime: readonly Task[]; asOf: number };
  areas: readonly LifeArea[];
  /** When the server read `days` (loadCalendar): saves up to then are in them. */
  asOf: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  windowNotes: { before: LocalDate | null; after: LocalDate | null };
  /** loadBasicsContext for the week; without it, no meals are drawn. */
  basics?: BasicsContext;
}) {
  useEditorContext(zone, areas);
  const withNeighbours = usePendingDays(serverDays, asOf);
  const year = Number(today.slice(0, 4));
  // Planned from the days as drawn (pending saves included), so a drag across days re-plans both.
  const planned = useWeekBasics(withNeighbours, basicsContext, zone, canonicalInstant(now));
  const [days, basics] = useMemo(() => {
    const end = addDays(start, 7);
    const shown = withNeighbours.map((d) => d.date >= start && d.date < end);
    return [withNeighbours.filter((_, i) => shown[i]), planned.filter((_, i) => shown[i])];
  }, [withNeighbours, planned, start]);
  const routine = basicsContext?.routine ?? DEFAULT_ROUTINE;
  // From the earliest morning's last hour of sleep (or breakfast); without basics, the wake time.
  const wake = basics.some((b) => b.length > 0)
    ? Math.min(...basics.map((b, i) => basicsStart(b, days[i]!.date, zone)))
    : routine.up;
  const startMinute = timelineStart(days, zone, wake);
  const off = offAreas(areas);
  const statsCtx = { off, awakeMinutes: 1440 - sleepTarget(routine) };
  const stats = days.map((day, i) => {
    const asleep = asleepRanges(basics[i] ?? []);
    // Free is the whole day less what's planned and asleep; without placed nights, from the wake hour.
    const from = asleep.length > 0 ? 0 : startMinute;
    return { date: day.date, stats: dayStats(day, zone, from, { ...statsCtx, asleep }) };
  });
  const empty = days.every((d) => d.allDay.length + d.timed.length + d.due.length === 0);
  const sentence = empty ? "Nothing planned." : weekSentence(stats);
  const areaColors = new Map(areas.map((a) => [a.id, a.color]));
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  const weekHref = (first: LocalDate) => `/week?start=${first}`;
  const showingToday = days.some((d) => d.date === today);
  const dropTarget = useRef<DropTarget>(null);

  return (
    <NowProvider now={now}>
      <div className="flex flex-col gap-3">
        <CalendarHeader
          title={`${formatShortDate(start, year)} – ${formatShortDate(addDays(start, 6), year)}`}
          meta={sentence ? <p className="text-sm text-muted-foreground">{sentence}</p> : null}
          nav={
            <>
              <NewEventButton date={showingToday ? today : start} today={today} zone={zone} />
              <ViewToggle
                view="week"
                weekHref={weekHref(start)}
                // This week's Month is today's month, even when the week began in the last one.
                monthHref={`/week?view=month&month=${(showingToday ? today : start).slice(0, 7)}`}
              />
              <WeekNav
                unit="week"
                prevHref={weekHref(addDays(start, -7))}
                nextHref={weekHref(addDays(start, 7))}
                currentHref="/week"
                currentLabel="This week"
                showingCurrent={showingToday}
              />
            </>
          }
        />
        <WindowNotes notes={windowNotes} currentYear={year} />
        <DropTargetContext.Provider value={dropTarget}>
          <InboxTray
            tasks={tasks.needsTime}
            asOf={tasks.asOf}
            now={canonicalInstant(now)}
            zone={zone}
            timeFormat={timeFormat}
            areas={areas}
          />
        </DropTargetContext.Provider>
        <div className="overflow-hidden rounded-[10px] border bg-card">
          <div className="grid grid-cols-[52px_repeat(7,minmax(0,1fr))]">
            <span />
            {stats.map(({ date, stats: s }) => {
              const day = Number(date.slice(8));
              return (
                <div
                  key={date}
                  className={cn(
                    "border-l px-2 pt-2.5 pb-2",
                    date < today && "text-muted-foreground",
                  )}
                >
                  <Link
                    href={`/?date=${date}`}
                    aria-label={`${weekdayOf(date)} ${day}`}
                    className="flex items-baseline gap-1.5 font-semibold hover:underline"
                  >
                    <span className="text-[13px] font-medium text-muted-foreground">
                      {weekdayOf(date)}
                    </span>
                    <span
                      className={cn(
                        date === today && "rounded-full bg-foreground px-[7px] text-background",
                      )}
                    >
                      {day}
                    </span>
                  </Link>
                  <p
                    className={cn(
                      "mt-0.5 text-xs text-muted-foreground",
                      s.heavy && "font-semibold text-destructive",
                    )}
                  >
                    {formatDuration(s.plannedMinutes)} planned
                  </p>
                </div>
              );
            })}
          </div>
          <WeekTopRow days={days} areaColors={areaColors} off={off} />
          <WeekGrid
            days={days}
            openAt={startMinute}
            zone={zone}
            timeFormat={timeFormat}
            areaColors={areaColors}
            areaNames={areaNames}
            off={off}
            dropTarget={dropTarget}
            basics={basics}
          />
        </div>
      </div>
      <EventSheet areaNames={areaNames} timeFormat={timeFormat} zone={zone} />
      <EventCard />
    </NowProvider>
  );
}
