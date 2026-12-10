import type { Metadata } from "next";
import { connection } from "next/server";
import { TodayView } from "@/components/calendar/today-view";
import { addDays, parseDayParam } from "@/modules/events/domain";
import { syncWindowNotes } from "@/modules/integrations/domain";
import {
  InstantSchema,
  LocalDateSchema,
  localDateAt,
  type LocalDate,
} from "@/modules/shared/domain";
import {
  loadBasicsContext,
  loadCalendar,
  loadDismissedNotices,
  loadProfileOrSignIn,
  loadSlipping,
  loadTaskList,
} from "./data";
import { toggleCheckoffAction } from "./areas/actions";
import { dismissNoticeAction, logSuggestionAction } from "./notice-action";

const noticeActions = { dismiss: dismissNoticeAction, log: logSuggestionAction };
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

  const [view, tasks, basics, dismissed, slipping] = await Promise.all([
    loadCalendar({ from: addDays(date, -DUE_DAYS), to: addDays(date, DUE_DAYS + 1) }, now),
    loadTaskList(now),
    loadBasicsContext({ from: date, to: addDays(date, 1) }),
    // Past days have no notices: no read.
    date < today ? [] : loadDismissedNotices(date),
    // Slipping is about today only.
    date === today ? loadSlipping() : null,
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
      nextDay={dayOf(addDays(date, 1))}
      dueDays={view.days}
      showDue={view.canvasConnected || dueItems.length > 0}
      tasks={tasks}
      areas={view.areas}
      asOf={view.asOf}
      zone={zone}
      timeFormat={profile.preferences.timeFormat}
      basics={basics}
      notices={{ dismissed, actions: noticeActions }}
      slipping={slipping ? { rows: slipping.rows, actions: slippingActions } : undefined}
      // The note is about the shown day, not the 15 days loaded for the Due list.
      windowNotes={
        view.googleConnected
          ? syncWindowNotes({ from: date, to: addDays(date, 1) }, now, zone)
          : { before: null, after: null }
      }
    />
  );
}
