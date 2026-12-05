import type { Metadata } from "next";
import { User } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Me" };

export default function MePage() {
  return (
    <>
      <PageHeader title="Me" />
      <EmptyState icon={User} title="Your recap starts after your first week." />
    </>
  );
}
