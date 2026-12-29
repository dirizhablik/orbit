import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SlippingList } from "@/components/calendar/slipping-list";
import { TodayView } from "@/components/calendar/today-view";
import { WhichArea } from "@/components/calendar/which-area";
import { SideSkeleton } from "@/components/layout/skeleton";
import type { TimeFormat } from "@/components/calendar/format";
import { unsureRows, WHICH_AREA_NOTICE } from "@/modules/area-guess/domain";
import { addDays, parseDayParam } from "@/modules/events/domain";
import type { LifeArea } from "@/modules/life-areas/domain";
import { syncWindowNotes } from "@/modules/integrations/domain";
import {
  InstantSchema,
  LocalDateSchema,
  localDateAt,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import {
  loadBasicsContext,
  loadCalendar,
  loadDismissedNotices,
  loadRoutineSuggestions,
  loadProfileOrSignIn,
  loadSlipping,
  loadTaskList,
} from "./data";
import { toggleCheckoffAction } from "./areas/actions";
import { answerAreaAction } from "./event-action";
import { answerRoutineSuggestionAction } from "./settings/routine-action";
import { dismissNoticeAction, logSuggestionAction } from "./notice-action";

const noticeActions = {
  dismiss: dismissNoticeAction,
  log: logSuggestionAction,
  answerRoutine: answerRoutineSuggestionAction,
};
const slippingActions = { ...noticeActions, checkoff: toggleCheckoffAction };

export const metadata: Metadata = { title: "Today" };

export const instant = false;

const DUE_DAYS = 7; // Due from Canvas: this many days either side of the shown day

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection(); // per request: reading the clock below is safe in this server component
  const profile = await loadProfileOrSignIn();
  const zone = profile.timeZone;
  const nowMs = new Date().getTime();
  const now = InstantSchema.parse(new Date(nowMs).toISOString());
  const today = LocalDateSchema.parse(localDateAt(nowMs, zone));
  const { date: param } = await searchParams;
  const date = parseDayParam(typeof param === "string" ? param : undefined, today);

  const [view, tasks, basics, dismissed, routineSuggestions] = await Promise.all([
    loadCalendar({ from: addDays(date, -DUE_DAYS), to: addDays(date, DUE_DAYS + 1) }, now),
    loadTaskList(now),
    loadBasicsContext({ from: date, to: addDays(date, 3) }),
    // Past days have no notices: no read.
    date < today ? ([] as string[]) : loadDismissedNotices(date),
    date === today ? loadRoutineSuggestions() : [],
  ]);
  const dayOf = (d: LocalDate) =>
    view.days.find((v) => v.date === d) ?? { date: d, allDay: [], timed: [], due: [] };
  const day = dayOf(date);
  const dueItems = view.days.flatMap((d) => d.due);

  return (
    <TodayView
      date={date}
      today={today}
      now={nowMs}
      day={day}
      prevDay={dayOf(addDays(date, -1))}
      nextDay={dayOf(addDays(date, 1))}
      dayAfterNext={dayOf(addDays(date, 2))}
      dueDays={view.days}
      showDue={view.canvasConnected || dueItems.length > 0}
      tasks={tasks}
      areas={view.areas}
      asOf={view.asOf}
      zone={zone}
      timeFormat={profile.preferences.timeFormat}
      basics={basics}
      notices={{ dismissed, routineSuggestions, actions: noticeActions }}
      // About today only; they stream in after the timeline, so Today never waits on them.
      side={
        date === today && (
          <>
            <Suspense fallback={<SideSkeleton />}>
              <Slipping
                date={date}
                now={now}
                zone={zone}
                timeFormat={profile.preferences.timeFormat}
                areas={view.areas}
              />
            </Suspense>
            {/* Today's read already holds the 7 days before and after: no second read. */}
            <WhichArea
              rows={
                dismissed.includes(WHICH_AREA_NOTICE)
                  ? []
                  : unsureRows(view.days, view.areas, addDays(today, -DUE_DAYS), zone)
              }
              areas={view.areas}
              answer={answerAreaAction}
              today={today}
              dismiss={dismissNoticeAction}
            />
          </>
        )
      }
      // The note is about the shown day, not the 15 days loaded for the Due list.
      windowNotes={
        view.googleConnected
          ? syncWindowNotes({ from: date, to: addDays(date, 1) }, now, zone)
          : { before: null, after: null }
      }
    />
  );
}

async function Slipping(props: {
  date: LocalDate;
  now: Instant;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areas: readonly LifeArea[];
}) {
  const { rows } = await loadSlipping();
  return <SlippingList rows={rows} actions={slippingActions} {...props} />;
}
