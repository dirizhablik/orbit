import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { OrbitWordmark } from "@/components/brand/orbit-mark";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AccountMenu } from "./account-menu";
import { TabNav } from "./tab-nav";

export function TopBar({
  displayName,
  inboxCount = 0,
}: {
  displayName: string;
  inboxCount?: number;
}) {
  return (
    <header className="flex h-14 items-center gap-7 px-7 max-[1000px]:gap-[18px] max-[760px]:h-[52px] max-[760px]:px-4">
      <Link
        href="/"
        aria-label="Orbit home"
        className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <OrbitWordmark />
      </Link>
      <TabNav inboxCount={inboxCount} />
      <div className="ml-auto flex items-center gap-4">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-disabled="true"
              aria-label="Ask Orbit"
              className="inline-flex cursor-default items-center gap-[7px] rounded-md border bg-card px-3.5 py-[7px] text-sm font-medium opacity-60 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MessageSquare aria-hidden="true" className="size-4" strokeWidth={1.6} />
              <span className="max-[1000px]:hidden max-[760px]:inline">Ask Orbit</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Ask Orbit arrives later.</TooltipContent>
        </Tooltip>
        <AccountMenu displayName={displayName} />
      </div>
    </header>
  );
}
