import type { Metadata } from "next";
import { CircleDot } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Today" };

export default function TodayPage() {
  return (
    <>
      <PageHeader title="Today" />
      <EmptyState
        icon={CircleDot}
        title="Your day shows up here once your calendar is connected."
      />
    </>
  );
}
