import type { Metadata } from "next";
import { connection } from "next/server";
import { AgendaList } from "@/components/agenda/agenda-list";
import { PageHeader } from "@/components/page-header";
import { weekRange } from "@/modules/events/domain";
import { loadAgenda, loadLifeAreas, loadProfileOrSignIn } from "../data";

export const metadata: Metadata = { title: "Week" };

export const instant = false;

export default async function WeekPage() {
  await connection(); // per request: reading the clock below is safe in this server component
  const profile = await loadProfileOrSignIn();
  const range = weekRange(new Date().getTime(), profile.timeZone, profile.preferences.weekStartsOn);
  const [agenda, areas] = await Promise.all([loadAgenda(range), loadLifeAreas()]);
  return (
    <>
      <PageHeader title="Week" />
      <AgendaList
        {...agenda}
        areas={areas}
        timeFormat={profile.preferences.timeFormat}
        zone={profile.timeZone}
      />
    </>
  );
}
