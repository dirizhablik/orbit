"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { PRIMARY_NAV, isActivePath } from "./navigation";

/** Header tabs; below 760px the same links become the bottom tab bar. The Inbox shows its count. */
export function TabNav({ inboxCount = 0 }: { inboxCount?: number }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Orbit"
      className="flex gap-1 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:z-10 max-[760px]:justify-around max-[760px]:border-t max-[760px]:bg-card max-[760px]:px-1 max-[760px]:pt-1.5 max-[760px]:pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
    >
      {PRIMARY_NAV.map(({ href, label, icon: Icon }) => {
        const active = isActivePath(pathname, href);
        const count = href === "/inbox" && inboxCount > 0 ? inboxCount : null;
        return (
          <Link
            key={href}
            href={href}
            aria-label={count ? `${label}, ${count} waiting` : label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-1.5 rounded-md px-3 py-[7px] text-[15px] font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              active && "bg-card text-foreground ring-1 ring-border hover:bg-card",
              "max-[760px]:flex-col max-[760px]:gap-[3px] max-[760px]:px-2 max-[760px]:py-1.5 max-[760px]:text-xs",
              active && "max-[760px]:bg-accent max-[760px]:ring-0",
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.6} />
            <span className={cn(!active && "max-[900px]:hidden max-[760px]:inline")}>{label}</span>
            {count && (
              <span className="text-xs text-muted-foreground tabular-nums max-[760px]:absolute max-[760px]:top-0.5 max-[760px]:right-1 max-[760px]:text-[11px]">
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
