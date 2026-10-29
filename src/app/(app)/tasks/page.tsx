import type { Metadata } from "next";
import { ListChecks } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Tasks" };

const GROUPS = [
  { title: "Overdue & due soon", description: "Deadlines in the next 7 days" },
  { title: "Someday", description: "Tasks without a deadline" },
] as const;

export default function TasksPage() {
  return (
    <>
      <PageHeader
        title="Tasks"
        description="Responsibilities with deadlines, priorities, and effort estimates. A deadline is when work is due, not when you plan to do it."
      />
      <div className="grid gap-6 md:grid-cols-2">
        {GROUPS.map(({ title, description }) => (
          <Card key={title}>
            <CardHeader>
              <CardTitle>
                <h2>{title}</h2>
              </CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState icon={ListChecks} title="No tasks yet" milestone="M2">
                Create, edit, and complete tasks, optionally linked to a commitment.
              </EmptyState>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
