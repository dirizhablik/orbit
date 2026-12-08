"use client";

import { useMemo } from "react";
import {
  dayStats,
  timelineStart,
  type CalendarDay,
  type CalendarItem,
} from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { EventCard } from "@/components/editor/event-card";
import { usePendingDays, useEditorContext } from "@/components/editor/editor-provider";
import { AllDayRow } from "./all-day-row";
import { CalendarHeader } from "./calendar-header";
import { NowProvider } from "./use-now";
import { DayNav } from "./day-nav";
import { DayTimeline } from "./day-timeline";
import { DueList } from "./due-list";
import { formatDayTitle, formatDuration, type TimeFormat } from "./format";
import { NewEventButton } from "./new-event-button";
import { NowStrip } from "./now-strip";
import { SelectedEventPanel } from "./selected-event-panel";
import { WindowNotes } from "./window-notes";

/** Today: one day's timeline with the Now strip, and Due from Canvas plus the open panel beside it; blocks open the card. */
export function TodayView({
  date,
  today,
  now,
  day: serverDay,
  nextDay: serverNext,
  dueItems,
  showDue,
  areas,
  asOf,
  zone,
  timeFormat,
  windowNotes,
}: {
  date: LocalDate;
  today: LocalDate;
  /** The instant the server rendered with, in epoch ms; the now line starts from it. */
  now: number;
  day: CalendarDay;
  /** The day after: a move past midnight can overlap its events. */
  nextDay?: CalendarDay;
  dueItems: readonly CalendarItem[];
  showDue: boolean;
  areas: readonly LifeArea[];
  /** When the server read `days` (loadCalendar): saves up to then are in them. */
  asOf: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  windowNotes: { before: LocalDate | null; after: LocalDate | null };
}) {
  useEditorContext(zone, areas);
  // Saves still in flight show over the server's day, so nothing flickers back.
  const serverDays = useMemo(
    () => (serverNext ? [serverDay, serverNext] : [serverDay]),
    [serverDay, serverNext],
  );
  const [day = serverDay, nextDay] = usePendingDays(serverDays, asOf);
  const start = timelineStart([day], zone);
  const stats = dayStats(day, zone, start);
  const areaColors = new Map(areas.map((a) => [a.id, a.color]));
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  const isToday = date === today;

  return (
    <NowProvider now={now}>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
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
          {isToday && <NowStrip day={day} zone={zone} timeFormat={timeFormat} />}
          <AllDayRow items={day.allDay} areaColors={areaColors} areaNames={areaNames} />
          <DayTimeline
            day={day}
            nextDay={nextDay}
            start={start}
            isToday={isToday}
            zone={zone}
            timeFormat={timeFormat}
            areaColors={areaColors}
            areaNames={areaNames}
          />
        </div>
        <aside className="flex min-w-0 flex-col gap-6 lg:pt-14">
          {showDue && (
            <DueList items={dueItems} areaColors={areaColors} zone={zone} timeFormat={timeFormat} />
          )}
          <SelectedEventPanel areaNames={areaNames} timeFormat={timeFormat} zone={zone} />
        </aside>
      </div>
      <EventCard />
    </NowProvider>
  );
}
