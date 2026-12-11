import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AccountForm } from "@/components/settings/account-form";
import { connectionErrorMessage } from "@/components/settings/connection-errors";
import { ConnectionsPanel } from "@/components/settings/connections-panel";
import { PlacesPanel } from "@/components/settings/places-panel";
import { RoutineForm } from "@/components/settings/routine-form";
import { PrivacyPanel } from "@/components/settings/privacy-panel";
import { InstantSchema } from "@/modules/shared/domain";
import {
  loadAskOrbitAi,
  loadConnections,
  loadLifeAreas,
  loadPlaces,
  loadProfile,
  loadRoutine,
  loadRoutineSuggestions,
} from "../../data";

export const metadata: Metadata = { title: "Settings" };

export const instant = false;

export default async function SettingsSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { section } = await params;
  if (
    section !== "privacy" &&
    section !== "routine" &&
    section !== "places" &&
    section !== "account" &&
    section !== "connections"
  )
    notFound();

  await connection(); // auth reads the clock
  if (section === "privacy") return <PrivacyPanel {...await loadAskOrbitAi()} />;
  if (section === "routine") {
    const [routine, suggestions, profile] = await Promise.all([
      loadRoutine(),
      loadRoutineSuggestions(),
      loadProfile(),
    ]);
    return (
      <RoutineForm
        routine={routine}
        suggestions={suggestions}
        timeFormat={profile.preferences.timeFormat}
      />
    );
  }
  if (section === "places") return <PlacesPanel {...await loadPlaces()} />;
  if (section === "connections") {
    const [{ error, picked }, connections, areas] = await Promise.all([
      searchParams,
      loadConnections(),
      loadLifeAreas(),
    ]);
    return (
      <ConnectionsPanel
        connections={connections}
        // Archived areas aren't offered as a calendar's default.
        areas={areas.filter((a) => a.archivedAt === null).map(({ id, name }) => ({ id, name }))}
        now={InstantSchema.parse(new Date().toISOString())}
        // Mapped here: the raw query value must not reach the client, not even in the RSC payload.
        errorMessage={typeof error === "string" ? connectionErrorMessage(error) : null}
        picked={picked === "google"}
      />
    );
  }
  const profile = await loadProfile();
  // The default zone (UTC) is not always in the platform list, so always include the current one.
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(profile.timeZone)) zones.unshift(profile.timeZone);
  return <AccountForm profile={profile} timeZones={zones} />;
}
