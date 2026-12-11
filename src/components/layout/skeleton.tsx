import { cn } from "@/lib/utils";

function Bar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)}
    />
  );
}

/**
 * A side section while it streams in: a heading bar and quiet rows. No text, so nothing of the
 * user's shows before it is read.
 */
export function SideSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-2.5">
      <Bar className="h-3.5 w-24" />
      {Array.from({ length: rows }, (_, i) => (
        <Bar key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

/** A page while it loads (loading.tsx): a title and rows; `side` adds Today's side column. */
export function PageSkeleton({ side = false }: { side?: boolean }) {
  return (
    <div
      role="status"
      aria-label="Loading"
      aria-busy="true"
      className={cn("grid gap-8 pt-3", side && "lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]")}
    >
      <div className="flex flex-col gap-3">
        <Bar className="h-7 w-48" />
        <Bar className="h-4 w-32" />
        {Array.from({ length: 6 }, (_, i) => (
          <Bar key={i} className="h-12 w-full" />
        ))}
      </div>
      {side && (
        <div className="hidden flex-col gap-6 lg:flex lg:pt-11">
          <SideSkeleton rows={3} />
          <SideSkeleton />
        </div>
      )}
    </div>
  );
}
