import Link from "next/link";
import { OrbitWordmark } from "@/components/brand/orbit-mark";
import { AskButton } from "@/components/ask/ask-sheet";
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
        <AskButton />
        <AccountMenu displayName={displayName} />
      </div>
    </header>
  );
}
