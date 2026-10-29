import type { Metadata } from "next";
import { CalendarClock, Flag, Inbox, Sparkles } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DEFAULT_LIFE_AREAS } from "@/modules/life-areas/domain";

export const metadata: Metadata = { title: "Dashboard" };

const SUMMARY = [
  { label: "Due today", hint: "Tasks with a deadline today" },
  { label: "Planned this week", hint: "Scheduled focus time" },
  { label: "Protected time", hint: "Rest and people, kept free" },
] as const;

export default function DashboardPage() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Today's agenda, upcoming deadlines, and how your week is balanced across the areas you care about."
      />

      <section aria-labelledby="quick-capture-heading" className="mb-6">
        <h2 id="quick-capture-heading" className="sr-only">
          Quick capture
        </h2>
        <label htmlFor="quick-capture" className="sr-only">
          Quick capture (coming soon)
        </label>
        <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 shadow-xs">
          <Inbox aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            id="quick-capture"
            disabled
            placeholder="Capture a task or event — e.g. “Essay draft Friday 2h” (coming soon)"
            className="w-full min-w-0 bg-transparent text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />
        </div>
      </section>

      <ul aria-label="Summary" className="mb-6 grid gap-4 sm:grid-cols-3">
        {SUMMARY.map(({ label, hint }) => (
          <li key={label}>
            <Card size="sm">
              <CardContent className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">No data yet</span>
                </p>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid gap-6">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Today</h2>
              </CardTitle>
              <CardDescription>Events, time blocks, and protected time for today.</CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState icon={CalendarClock} title="Nothing scheduled yet" milestone="M2">
                Your agenda will appear here once events and time blocks are stored.
              </EmptyState>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Upcoming deadlines</h2>
              </CardTitle>
              <CardDescription>The next two weeks, ordered by urgency.</CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState icon={Flag} title="No deadlines yet" milestone="M2">
                Add tasks with due dates and they will be listed here.
              </EmptyState>
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Balance</h2>
              </CardTitle>
              <CardDescription>
                Suggested starting areas. You choose your own in onboarding.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {DEFAULT_LIFE_AREAS.map((area) => (
                  <li key={area.kind} className="flex items-center gap-3 text-sm">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: area.color }}
                    />
                    <span className="flex-1">{area.name}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Recommendations</h2>
              </CardTitle>
              <CardDescription>Suggestions you can approve or reject.</CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState icon={Sparkles} title="No suggestions yet" milestone="M4">
                The planner proposes changes with its reasons. Nothing changes without your
                approval.
              </EmptyState>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
