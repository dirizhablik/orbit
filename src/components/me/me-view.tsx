import type { ReactNode } from "react";
import type { MeSummary } from "@/modules/insights/domain";
import { GoalSquares } from "./goal-squares";
import { PatternList } from "./pattern-list";
import { TimeHeatmap } from "./time-heatmap";
import { TrendLines } from "./trend-lines";
import { WeekBars } from "./week-bars";

function Section({
  id,
  title,
  subtitle,
  children,
}: {
  id: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={id} className="text-lg font-semibold tracking-[-0.01em]">
          {title}
        </h2>
        {subtitle && <span className="text-[13px] text-muted-foreground">{subtitle}</span>}
      </div>
      {children}
    </section>
  );
}

/** Me, top to bottom: this week, trends, goals, time of day, patterns. Empty sections are left out. */
export function MeView({ me }: { me: MeSummary }) {
  const showPatterns = !me.enoughHistory || me.patterns.length > 0;
  return (
    <div className="grid gap-8 pb-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
      <div className="grid gap-8">
        <Section id="me-week" title="This week" subtitle="Compared with your usual week">
          <WeekBars lead={me.lead} bars={me.bars} notCounted={me.notCounted} />
        </Section>
        {me.trends.length > 0 && (
          <Section id="me-trends" title="Last 8 weeks">
            <TrendLines trends={me.trends} />
          </Section>
        )}
        {me.goals.length > 0 && (
          <Section id="me-goals" title="Goals" subtitle="Each square is a week">
            <GoalSquares goals={me.goals} />
          </Section>
        )}
      </div>
      <div className="grid gap-8">
        {me.heat.length > 0 && (
          <Section id="me-when" title="When you do things">
            <TimeHeatmap rows={me.heat} />
          </Section>
        )}
        {showPatterns && (
          <Section
            id="me-patterns"
            title="Patterns"
            subtitle="What Orbit noticed in your last 8 weeks"
          >
            <PatternList patterns={me.patterns} labelledBy="me-patterns" />
          </Section>
        )}
      </div>
    </div>
  );
}
