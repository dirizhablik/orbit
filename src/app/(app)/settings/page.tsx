import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

export const metadata: Metadata = { title: "Settings" };

const SECTIONS = [
  {
    title: "Profile",
    description: "Display name, time zone, week start, and time format.",
    milestone: "M1",
  },
  {
    title: "Planning preferences",
    description: "Working windows, buffers, session lengths, and daily limits.",
    milestone: "M4",
  },
  {
    title: "Calendar connections",
    description: "Read-only Google Calendar access. You can disconnect at any time.",
    milestone: "M5",
  },
  {
    title: "Data & privacy",
    description: "Export everything you have stored, or delete your account and data.",
    milestone: "M1",
  },
] as const;

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Manage your profile, preferences, connections, and data."
      />
      <Card>
        {SECTIONS.map(({ title, description, milestone }, index) => (
          <div key={title}>
            {index > 0 ? <Separator /> : null}
            <CardHeader className="py-1">
              <CardTitle>
                <h2>{title}</h2>
              </CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="pb-1">
              <p className="text-xs text-muted-foreground">Available in {milestone}</p>
            </CardContent>
          </div>
        ))}
      </Card>
    </>
  );
}
