import type { ReactNode } from "react";

/** The prototype's page heading: a big title, a muted line beside it, and navigation on the right. */
export function CalendarHeader({
  title,
  meta,
  nav,
}: {
  title: string;
  meta?: ReactNode;
  nav: ReactNode;
}) {
  return (
    <header className="mt-2.5 mb-1 flex flex-wrap items-baseline gap-x-3.5 gap-y-2">
      <h1 className="text-[28px] leading-[1.1] font-semibold tracking-[-0.02em]">{title}</h1>
      {meta}
      <div className="ml-auto flex gap-1.5 self-center">{nav}</div>
    </header>
  );
}
