import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";

export const metadata: Metadata = { title: "Life areas" };

export default function LifePage() {
  return (
    <>
      <PageHeader
        title="Life areas"
        description="The areas of life you value, each with its commitments, goals, and routines. These are suggestions — rename, remove, or add your own."
      />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {DEFAULT_LIFE_AREAS.map((area) => (
          <li key={area.kind}>
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: area.color }}
                  />
                  <h2>{area.name}</h2>
                </CardTitle>
                <CardDescription>No commitments, goals, or routines yet.</CardDescription>
              </CardHeader>
              <CardContent className="mt-auto">
                <p className="text-xs text-muted-foreground">Suggested area · editable in M2</p>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
