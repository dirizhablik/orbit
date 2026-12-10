import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { loadLifeAreas } from "../data";

export const metadata: Metadata = { title: "Areas" };

export const instant = false;

export default async function AreasPage() {
  await connection(); // auth reads the clock; a prefetch must not try to prerender it
  const areas = (await loadLifeAreas()).filter((a) => a.archivedAt === null);
  return (
    <>
      <PageHeader title="Areas" />
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {areas.map((area) => (
          <li
            key={area.id}
            className="flex items-center gap-3 rounded-[10px] border bg-card px-4 py-3.5"
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: area.color }}
            />
            <span className="font-medium">{area.name}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
