import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";

export const metadata: Metadata = { title: "Calendar" };

const VIEWS = ["Day", "Week", "Month"] as const;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export default function CalendarPage() {
  return (
    <>
      <PageHeader
        title="Calendar"
        description="Events, scheduled work sessions, and protected time in one view, with busy and free availability."
        actions={
          <div
            role="group"
            aria-label="Calendar view (coming soon)"
            className="inline-flex rounded-lg border bg-muted p-0.5"
          >
            {VIEWS.map((view) => (
              <button
                key={view}
                type="button"
                disabled
                aria-pressed={view === "Week"}
                className="rounded-md px-3 py-1 text-xs font-medium text-muted-foreground disabled:cursor-not-allowed aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                {view}
              </button>
            ))}
          </div>
        }
      />
      <Card className="py-0">
        <CardContent className="px-0">
          <div
            aria-hidden="true"
            className="grid grid-cols-7 border-b text-center text-xs font-medium text-muted-foreground"
          >
            {WEEKDAYS.map((day) => (
              <div key={day} className="py-2.5">
                {day}
              </div>
            ))}
          </div>
          <div className="p-4 sm:p-8">
            <EmptyState icon={CalendarDays} title="Your calendar is empty" milestone="M2–M5">
              Local events and time blocks arrive first; read-only Google Calendar sync follows.
              All-day, recurring, and time-zone semantics are preserved.
            </EmptyState>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
