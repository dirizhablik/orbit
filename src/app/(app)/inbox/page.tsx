import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { InboxList } from "@/components/tasks/inbox-list";
import { InstantSchema } from "@/modules/shared/domain";
import { loadLifeAreas, loadProfileOrSignIn, loadTaskList } from "../data";

export const metadata: Metadata = { title: "Inbox" };

export const instant = false;

export default async function InboxPage() {
  await connection(); // per request: reading the clock below is safe in this server component
  const profile = await loadProfileOrSignIn(); // first: signed out redirects, not an error
  const now = InstantSchema.parse(new Date().toISOString());
  const [list, areas] = await Promise.all([loadTaskList(now), loadLifeAreas()]);
  return (
    <>
      <PageHeader
        title="Inbox"
        description="Things you added without a time. Orbit suggests one for each."
      />
      <InboxList
        tasks={list.needsTime}
        slots={list.slots}
        asOf={list.asOf}
        now={now}
        zone={profile.timeZone}
        timeFormat={profile.preferences.timeFormat}
        areas={areas}
      />
    </>
  );
}
