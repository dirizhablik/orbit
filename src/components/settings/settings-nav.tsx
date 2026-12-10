"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Route } from "next";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { href: "/settings/routine", label: "Routine" },
  { href: "/settings/places", label: "Places" },
  { href: "/settings/account", label: "Account" },
  { href: "/settings/connections", label: "Connections" },
  { href: "/settings/privacy", label: "Data and privacy" },
] as const;

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings sections">
      <ul className="flex flex-col gap-0.5 max-[760px]:flex-row max-[760px]:flex-wrap">
        {SECTIONS.map(({ href, label }) => {
          const active = pathname === href;
          return (
            <li key={href}>
              <Link
                href={href as Route}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-md px-3 py-2 text-sm font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  active && "bg-card text-foreground ring-1 ring-border hover:bg-card",
                )}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
