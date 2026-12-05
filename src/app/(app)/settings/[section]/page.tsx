import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AccountForm } from "@/components/settings/account-form";
import { PrivacyPanel } from "@/components/settings/privacy-panel";
import { loadProfile } from "../../data";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (section === "privacy") return <PrivacyPanel />;
  if (section !== "account") notFound();

  await connection(); // auth reads the clock
  const profile = await loadProfile();
  // The default zone (UTC) is not always in the platform list, so always include the current one.
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(profile.timeZone)) zones.unshift(profile.timeZone);
  return <AccountForm profile={profile} timeZones={zones} />;
}
