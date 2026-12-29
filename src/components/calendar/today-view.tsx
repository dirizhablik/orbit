"use client";

import { useMemo, useRef, type ReactNode } from "react";
import {
  DEFAULT_ROUTINE,
  sleepTarget,
  type BasicsContext,
  type RoutineSuggestion,
} from "@/modules/basics/domain";
import {
  addDays,
  dayStats,
  offAreas,
  timelineStart,
  type CalendarDay,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  canonicalInstant,
  type Instant,
  type LocalDate,
  type TaskId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import type { Task } from "@/modules/tasks/domain";
import { NotScheduledList } from "@/components/tasks/not-scheduled-list";
import { DropTargetContext, type DropTarget } from "@/components/tasks/use-list-drag";
import { EventCard } from "@/components/editor/event-card";
import { usePendingDays, useEditorContext } from "@/components/editor/editor-provider";
import { AllDayRow } from "./all-day-row";
import { CalendarHeader } from "./calendar-header";
import { NowProvider } from "./use-now";
import { DayNav } from "./day-nav";
import { DayTimeline } from "./day-timeline";
import { DueList } from "./due-list";
import { formatDayTitle, formatDuration, type TimeFormat } from "./format";
import { FromOrbit, type NoticeActions } from "./from-orbit";
import { NewEventButton } from "./new-event-button";
import { NowStrip } from "./now-strip";
import { SelectedEventPanel } from "./selected-event-panel";
import { asleepRanges, basicsStart, useBasics, useWeekBasics } from "./use-basics";
import { WindowNotes } from "./window-notes";

/**
 * Today: one day's timeline with the Now strip; beside it the open panel, Not scheduled yet and Due
 * from Canvas, whose rows drag onto the timeline. Blocks open the card.
 */
export function TodayView({
  date,
  today,
  now,
  day: serverDay,
  prevDay: serverPrev,
  nextDay: serverNext,
  dayAfterNext,
  dueDays: serverDueDays,
  showDue,
  tasks,
  areas,
  asOf,
  zone,
  timeFormat,
  windowNotes,
  basics: basicsContext,
  notices,
  side,
}: {
  date: LocalDate;
  today: LocalDate;
  /** The instant the server rendered with, in epoch ms; the now line starts from it. */
  now: number;
  day: CalendarDay;
  /** The day before: last night's sleep is planned around its evening. */
  prevDay?: CalendarDay;
  /** The day after: a move past midnight can overlap its events (and tonight's sleep its morning). */
  nextDay?: CalendarDay;
  /** Two days on: the night that starts tomorrow can end in its morning (the sleep notices). */
  dayAfterNext?: CalendarDay;
  /** The days whose Due items the list shows. */
  dueDays: readonly CalendarDay[];
  showDue: boolean;
  /** loadTaskList: the Inbox's tasks, every open Canvas task and their slots, read at `asOf`. */
  tasks: {
    needsTime: readonly Task[];
    slots: Readonly<Record<TaskId, Instant | null>>;
    canvas: readonly Task[];
    asOf: number;
  };
  areas: readonly LifeArea[];
  /** When the server read `days` (loadCalendar): saves up to then are in them. */
  asOf: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  windowNotes: { before: LocalDate | null; after: LocalDate | null };
  /** loadBasicsContext for the shown day; without it, no basics are drawn. */
  basics?: BasicsContext;
  /** The day's dismissed notice ids and the actions a notice tap calls; without it, no From Orbit. */
  notices?: {
    dismissed: readonly string[];
    routineSuggestions?: readonly RoutineSuggestion[];
    actions: NoticeActions;
  };
  /** Sections streamed in after the timeline (Slipping, Which area?), last in the side column. */
  side?: ReactNode;
}) {
  useEditorContext(zone, areas);
  // Saves still in flight show over the server's day, so nothing flickers back.
  const serverDays = useMemo(
    () => [serverDay, serverNext, serverPrev].filter((d) => d !== undefined),
    [serverDay, serverNext, serverPrev],
  );
  const shown = usePendingDays(serverDays, asOf);
  const day = shown[0] ?? serverDay;
  const nextDay = shown.find((d) => d.date === addDays(date, 1));
  const prevDay = shown.find((d) => d.date === addDays(date, -1));
  // Checked off, it leaves at once; scheduled, it reads "Working on it" at once.
  const dueItems = usePendingDays(serverDueDays, asOf).flatMap((d) => d.due);
  const dropTarget = useRef<DropTarget>(null);
  const nowAt = canonicalInstant(now);
  // Planned from the day as drawn (pending saves included), so they move as the student edits.
  const basics = useBasics(day, basicsContext, zone, nowAt, { prev: prevDay, next: nextDay });
  // The two days after: a night placed after midnight shows only on the day it ends.
  const aheadDays = useMemo(
    () => [
      day,
      nextDay ?? { date: addDays(date, 1), allDay: [], timed: [], due: [] },
      dayAfterNext ?? { date: addDays(date, 2), allDay: [], timed: [], due: [] },
    ],
    [day, nextDay, dayAfterNext, date],
  );
  const aheadBasics = useWeekBasics(aheadDays, basicsContext, zone, nowAt);
  const ahead = useMemo(() => aheadBasics.slice(1).flat(), [aheadBasics]);
  const routine = basicsContext?.routine ?? DEFAULT_ROUTINE;
  // From the last hour of last night's sleep (or an earlier breakfast); without basics, the wake time.
  const wake = basics.length > 0 ? basicsStart(basics, date, zone) : routine.up;
  const start = timelineStart([day], zone, wake);
  const off = offAreas(areas);
  const asleep = asleepRanges(basics);
  // Free is the whole day less what's planned and asleep; without placed nights, from the wake hour.
  const stats = dayStats(day, zone, asleep.length > 0 ? 0 : start, {
    off,
    awakeMinutes: 1440 - sleepTarget(routine),
    asleep,
  });
  const areaColors = new Map(areas.map((a) => [a.id, a.color]));
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  const isToday = date === today;

  return (
    <NowProvider now={now}>
      <div className="grid gap-8 lg:h-full lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)] lg:pb-4">
        <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
          <CalendarHeader
            title={formatDayTitle(date)}
            meta={
              <p className="flex gap-5 text-sm text-muted-foreground tabular-nums">
                <span>{formatDuration(stats.plannedMinutes)} planned</span>
                <span>{formatDuration(stats.freeMinutes)} free</span>
              </p>
            }
            nav={
              <>
                <NewEventButton date={date} today={today} zone={zone} />
                <DayNav date={date} today={today} />
              </>
            }
          />
          <WindowNotes notes={windowNotes} currentYear={Number(today.slice(0, 4))} />
          {isToday && <NowStrip day={day} zone={zone} timeFormat={timeFormat} basics={basics} />}
          <AllDayRow items={day.allDay} areaColors={areaColors} areaNames={areaNames} off={off} />
          <DayTimeline
            day={day}
            nextDay={nextDay}
            openAt={start}
            isToday={isToday}
            zone={zone}
            timeFormat={timeFormat}
            areaColors={areaColors}
            areaNames={areaNames}
            off={off}
            dropTarget={dropTarget}
            basics={basics}
          />
        </div>
        <aside className="flex min-w-0 flex-col gap-6 lg:-mx-1 lg:min-h-0 lg:overflow-y-auto lg:px-1 lg:pt-14 lg:pb-6">
          <DropTargetContext.Provider value={dropTarget}>
            <SelectedEventPanel areaNames={areaNames} timeFormat={timeFormat} zone={zone} />
            {notices && basicsContext && (
              <FromOrbit
                key={date} // a new day starts with no notices hidden and the pager at 1
                date={date}
                zone={zone}
                timeFormat={timeFormat}
                items={day.timed}
                basics={basics}
                ahead={ahead}
                context={basicsContext}
                areas={areas}
                dismissed={notices.dismissed}
                routineSuggestions={notices.routineSuggestions}
                actions={notices.actions}
              />
            )}
            <NotScheduledList
              tasks={tasks.needsTime}
              slots={tasks.slots}
              asOf={tasks.asOf}
              now={nowAt}
              zone={zone}
              timeFormat={timeFormat}
              areas={areas}
            />
            {showDue && (
              <DueList
                items={dueItems}
                tasks={tasks.canvas}
                slots={tasks.slots}
                now={nowAt}
                areas={areas}
                areaColors={areaColors}
                zone={zone}
                timeFormat={timeFormat}
              />
            )}
            {side}
          </DropTargetContext.Provider>
        </aside>
      </div>
      <EventCard />
    </NowProvider>
  );
}
