import type { Route } from "next";
import { CircleDot, Columns3, Inbox, LayoutGrid, User, type LucideIcon } from "lucide-react";

export interface NavItem {
  readonly href: Route;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** The five tabs, in header order. */
export const PRIMARY_NAV: readonly NavItem[] = [
  { href: "/", label: "Today", icon: CircleDot },
  { href: "/week", label: "Week", icon: Columns3 },
  { href: "/areas", label: "Areas", icon: LayoutGrid },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/me", label: "Me", icon: User },
];

/** True when `pathname` is `href` itself or a route nested beneath it. */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
