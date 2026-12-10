import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ChevronLeft } from "lucide-react";
import { AreaDetail } from "@/components/areas/area-detail";
import { AreaList } from "@/components/areas/area-list";
import { PageHeader } from "@/components/page-header";
import { LifeAreaIdSchema } from "@/modules/shared/domain";
import { loadAreas, loadProfileOrSignIn } from "../../data";

export const metadata: Metadata = { title: "Areas" };

export const instant = false;

/** One area's page: beside the list on wide screens, alone with a way back on phones. */
export default async function AreaPage({ params }: { params: Promise<{ id: string }> }) {
  await connection(); // auth reads the clock
  await loadProfileOrSignIn(); // first: signed out redirects, not an error
  const id = LifeAreaIdSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const { list, detail, ...view } = await loadAreas(id.data);
  // Someone else's, unknown or archived: archived areas have no page of their own.
  if (!detail || detail.area.archivedAt !== null) notFound();
  return (
    <>
      <PageHeader title="Areas" />
      <div className="grid gap-7 pb-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] lg:items-start">
        <div className="max-lg:hidden">
          <AreaList items={list} currentId={detail.area.id} {...view} />
        </div>
        <div>
          <Link
            href="/areas"
            className="mb-3 inline-flex items-center gap-1 rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            All areas
          </Link>
          <AreaDetail key={detail.area.id} detail={detail} {...view} />
        </div>
      </div>
    </>
  );
}
