import type { Metadata } from "next";
import { connection } from "next/server";
import { AgendaList } from "@/components/agenda/agenda-list";
import { PageHeader } from "@/components/page-header";
import { todayRange } from "@/modules/events/domain";
import { loadAgenda, loadLifeAreas, loadProfileOrSignIn } from "./data";

export const metadata: Metadata = { title: "Today" };

export const instant = false;

export default async function TodayPage() {
  await connection(); // per request: reading the clock below is safe in this server component
  const profile = await loadProfileOrSignIn();
  const [agenda, areas] = await Promise.all([
    loadAgenda(todayRange(new Date().getTime(), profile.timeZone)),
    loadLifeAreas(),
  ]);
  return (
    <>
      <PageHeader title="Today" />
      <AgendaList
        {...agenda}
        areas={areas}
        timeFormat={profile.preferences.timeFormat}
        zone={profile.timeZone}
      />
    </>
  );
}
