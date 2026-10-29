import type { Metadata } from "next";
import { Check, ScanSearch, Waypoints } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Planner" };

const STEPS = [
  {
    icon: ScanSearch,
    title: "Orbit analyzes",
    body: "Deadlines, effort, fixed commitments, and protected time are checked for conflicts and overload.",
  },
  {
    icon: Waypoints,
    title: "Orbit proposes",
    body: "Suggested work sessions and changes, each with its reasons and a confidence level.",
  },
  {
    icon: Check,
    title: "You decide",
    body: "Approve or reject every proposal. Nothing on your schedule changes without your approval.",
  },
] as const;

export default function PlannerPage() {
  return (
    <>
      <PageHeader
        title="Planner"
        description="Deterministic, explainable planning suggestions. The planner recommends; you stay in control."
      />
      <ol className="mb-6 grid gap-4 md:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, body }, index) => (
          <li key={title}>
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Icon aria-hidden="true" className="size-4 text-primary" />
                  <h2>
                    <span className="sr-only">Step {index + 1}: </span>
                    {title}
                  </h2>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{body}</p>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
      <EmptyState icon={Waypoints} title="No proposals to review" milestone="M4">
        Proposals will be listed here for review once the planning engine is built.
      </EmptyState>
    </>
  );
}
