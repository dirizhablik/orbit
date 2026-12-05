import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { SettingsNav } from "@/components/settings/settings-nav";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid grid-cols-[200px_minmax(0,1fr)] gap-8 pb-6 max-[760px]:grid-cols-1 max-[760px]:gap-4">
        <SettingsNav />
        <div className="max-w-[720px]">{children}</div>
      </div>
    </>
  );
}
