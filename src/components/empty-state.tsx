import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  /** Roadmap milestone that delivers this surface, e.g. "M2". */
  milestone?: string;
  className?: string;
}

/**
 * Honest placeholder for surfaces that are not built yet. It says what will
 * appear and when, rather than showing fabricated sample data.
 */
export function EmptyState({ icon: Icon, title, children, milestone, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center",
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{children}</p>
      </div>
      {milestone ? (
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          Planned · {milestone}
        </span>
      ) : null}
    </div>
  );
}
