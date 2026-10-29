"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { isActivePath, NAV_SECTIONS, type NavSection } from "./navigation";

interface SidebarNavProps {
  /** Section key rather than items: icon components cannot cross the server/client boundary. */
  section: NavSection;
  /** Called after a link is chosen, e.g. to close the mobile sheet. */
  onNavigate?: () => void;
}

/** True for a plain left click; false for cmd/ctrl/shift/alt or middle clicks that open new tabs. */
function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function SidebarNav({ section, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();
  const { label, items } = NAV_SECTIONS[section];

  return (
    <nav aria-label={label}>
      <ul className="flex flex-col gap-0.5">
        {items.map(({ href, label: itemLabel, icon: Icon }) => {
          const active = isActivePath(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                onClick={(event) => {
                  if (isPlainClick(event)) onNavigate?.();
                }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors outline-none",
                  "focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    active ? "text-sidebar-primary" : "text-sidebar-foreground/60",
                  )}
                />
                {itemLabel}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
