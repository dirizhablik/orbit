"use client";

import type { Route } from "next";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { User } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// Settings pages arrive in Task 9; typed routes don't know them yet.
const SETTINGS = "/settings/account" as Route;
const PRIVACY = "/settings/privacy" as Route;

const noop = () => () => {};

export function AccountMenu({ displayName }: { displayName: string }) {
  // Disabled until hydration so an early click is not lost.
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={!hydrated}
          aria-label="Account and settings"
          aria-haspopup="menu"
          className="grid size-[34px] place-items-center rounded-full border bg-card text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground"
        >
          <User aria-hidden="true" className="size-4" strokeWidth={1.6} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 p-1.5">
        <div className="px-2.5 pt-2 pb-2.5 text-[13px] text-muted-foreground">
          <b className="block truncate text-sm font-semibold text-foreground">{displayName}</b>
          Signed in
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={SETTINGS}>Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={PRIVACY}>Data and privacy</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <form method="post" action="/auth/sign-out">
          <DropdownMenuItem asChild>
            <button type="submit" className="w-full">
              Sign out
            </button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
