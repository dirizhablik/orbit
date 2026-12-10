import type { Metadata } from "next";
import { connection } from "next/server";
import { AreaDetail } from "@/components/areas/area-detail";
import { AreaList } from "@/components/areas/area-list";
import { PageHeader } from "@/components/page-header";
import { loadAreas, loadProfileOrSignIn } from "../data";

export const metadata: Metadata = { title: "Areas" };

export const instant = false;

/** The list; on wide screens the first area's page beside it. */
export default async function AreasPage() {
  await connection(); // auth reads the clock; a prefetch must not try to prerender it
  await loadProfileOrSignIn(); // first: signed out redirects, not an error
  const { list, detail, ...view } = await loadAreas(null);
  return (
    <>
      <PageHeader title="Areas" />
      <div className="grid gap-7 pb-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] lg:items-start">
        <AreaList items={list} currentId={detail?.area.id ?? null} {...view} />
        {detail && (
          <div className="max-lg:hidden">
            <AreaDetail key={detail.area.id} detail={detail} {...view} />
          </div>
        )}
      </div>
    </>
  );
}
