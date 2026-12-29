import type { Metadata } from "next";
import { connection } from "next/server";
import { MonthView } from "@/components/calendar/month-grid";
import { WeekView } from "@/components/calendar/week-view";
import { addDays, monthGridRange, parseMonthParam, parseWeekParam } from "@/modules/events/domain";
import { syncWindowNotes } from "@/modules/integrations/domain";
import { InstantSchema, LocalDateSchema, localDateAt } from "@/modules/shared/domain";
import { loadBasicsContext, loadCalendar, loadProfileOrSignIn, loadTaskList } from "../data";

export const metadata: Metadata = { title: "Week" };

export const instant = false;

const one = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

export default async function WeekPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection(); // per request: reading the clock below is safe in this server component
  const profile = await loadProfileOrSignIn();
  const zone = profile.timeZone;
  const { weekStartsOn, timeFormat } = profile.preferences;
  const nowMs = new Date().getTime();
  const now = InstantSchema.parse(new Date(nowMs).toISOString());
  const today = LocalDateSchema.parse(localDateAt(nowMs, zone));
  const params = await searchParams;

  if (one(params.view) === "month") {
    const month = parseMonthParam(one(params.month), today);
    const view = await loadCalendar(monthGridRange(month, weekStartsOn), now);
    return (
      <MonthView
        month={month}
        today={today}
        days={view.days}
        areas={view.areas}
        asOf={view.asOf}
        zone={zone}
        timeFormat={timeFormat}
        windowNotes={view.windowNotes}
      />
    );
  }

  const start = parseWeekParam(one(params.start), today, weekStartsOn);
  const range = { from: start, to: addDays(start, 7) };
  // A day either side: the nights at the week's edges are planned around them.
  const around = { from: addDays(start, -1), to: addDays(start, 8) };
  const [view, tasks, basics] = await Promise.all([
    loadCalendar(around, now),
    loadTaskList(now),
    loadBasicsContext(around),
  ]);
  return (
    <WeekView
      start={start}
      today={today}
      now={nowMs}
      days={view.days}
      tasks={tasks}
      areas={view.areas}
      asOf={view.asOf}
      zone={zone}
      timeFormat={timeFormat}
      // About the week shown, not the day either side.
      windowNotes={
        view.googleConnected ? syncWindowNotes(range, now, zone) : { before: null, after: null }
      }
      basics={basics}
    />
  );
}
