import Link from "next/link";
import type { ReactNode } from "react";
import { OrbitWordmark } from "@/components/brand/orbit-mark";
import { MobileNav } from "./mobile-nav";
import { SidebarNav } from "./sidebar-nav";
import { ThemeToggle } from "./theme-toggle";

/**
 * Authenticated application frame: fixed sidebar from `lg` up, a top bar
 * with a slide-over menu below it. Pages render inside `<main id="main">`.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-16 items-center px-5">
          <Link
            href="/"
            aria-label="Orbit home"
            className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <OrbitWordmark />
          </Link>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-6 overflow-y-auto px-3 pt-2 pb-4">
          <SidebarNav section="primary" />
          <div className="flex flex-col gap-3">
            <SidebarNav section="secondary" />
            <div className="flex items-center justify-between rounded-lg border border-sidebar-border px-3 py-2">
              <span className="text-xs text-muted-foreground">Appearance</span>
              <ThemeToggle />
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/85 px-3 backdrop-blur supports-backdrop-filter:bg-background/70 lg:hidden">
          <div className="flex items-center gap-1">
            <MobileNav />
            <Link
              href="/"
              aria-label="Orbit home"
              className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <OrbitWordmark />
            </Link>
          </div>
          <ThemeToggle />
        </header>

        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
