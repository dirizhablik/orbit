import type { Route } from "next";
import {
  CalendarDays,
  Compass,
  LayoutDashboard,
  ListChecks,
  Settings,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  readonly href: Route;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** Primary navigation. Order is the order shown in the sidebar and mobile menu. */
export const PRIMARY_NAV: readonly NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    icon: LayoutDashboard,
  },
  {
    href: "/calendar",
    label: "Calendar",
    icon: CalendarDays,
  },
  {
    href: "/tasks",
    label: "Tasks",
    icon: ListChecks,
  },
  {
    href: "/life",
    label: "Life areas",
    icon: Compass,
  },
  {
    href: "/planner",
    label: "Planner",
    icon: Waypoints,
  },
];

export const SECONDARY_NAV: readonly NavItem[] = [
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
  },
];

/** True when `pathname` is `href` itself or a route nested beneath it. */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export type NavSection = "primary" | "secondary";

export const NAV_SECTIONS: Readonly<
  Record<NavSection, { readonly label: string; readonly items: readonly NavItem[] }>
> = {
  primary: { label: "Main", items: PRIMARY_NAV },
  secondary: { label: "Account", items: SECONDARY_NAV },
};
