import type { Metadata } from "next";
import { connection } from "next/server";
import { MeView } from "@/components/me/me-view";
import { PageHeader } from "@/components/page-header";
import { loadMe, loadProfileOrSignIn } from "../data";

export const metadata: Metadata = { title: "Me" };

export const instant = false;

/** Where the user's time goes: this week, trends, goals, time of day and patterns. */
export default async function MePage() {
  await connection(); // auth reads the clock; a prefetch must not try to prerender it
  await loadProfileOrSignIn(); // first: signed out redirects, not an error
  return (
    <>
      <PageHeader title="Me" />
      <MeView me={await loadMe()} />
    </>
  );
}
