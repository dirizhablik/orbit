import type { Metadata } from "next";
import { Columns3 } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Week" };

export default function WeekPage() {
  return (
    <>
      <PageHeader title="Week" />
      <EmptyState
        icon={Columns3}
        title="Your week shows up here once your calendar is connected."
      />
    </>
  );
}
