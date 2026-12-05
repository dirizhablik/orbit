"use client";

import { useEffect, useState, useTransition } from "react";
import { saveAccount } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import type { UserProfile } from "@/modules/profile/domain";

const field =
  "h-8 w-full max-w-72 rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Row({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-5 border-t px-4 py-3 first:border-t-0 max-[760px]:grid-cols-1 max-[760px]:gap-2">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      {children}
    </div>
  );
}

export function AccountForm({ profile, timeZones }: { profile: UserProfile; timeZones: string[] }) {
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  function onSubmit(formData: FormData) {
    start(async () => {
      const { ok } = await saveAccount(formData);
      setNotice(ok ? "Saved" : "Check your entries and try again.");
    });
  }

  return (
    <form action={onSubmit}>
      <h2 className="mb-4 text-xl font-semibold tracking-tight">Account</h2>
      <div className="mb-4 rounded-xl border bg-card">
        <Row label="Name" id="displayName">
          <input
            id="displayName"
            name="displayName"
            defaultValue={profile.displayName}
            maxLength={100}
            required
            className={field}
          />
        </Row>
        <Row label="Time zone" id="timeZone">
          <select id="timeZone" name="timeZone" defaultValue={profile.timeZone} className={field}>
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Week starts on" id="weekStartsOn">
          <select
            id="weekStartsOn"
            name="weekStartsOn"
            defaultValue={profile.preferences.weekStartsOn}
            className={field}
          >
            <option value="monday">Monday</option>
            <option value="sunday">Sunday</option>
          </select>
        </Row>
        <Row label="Time format" id="timeFormat">
          <select
            id="timeFormat"
            name="timeFormat"
            defaultValue={profile.preferences.timeFormat}
            className={field}
          >
            <option value="12h">12-hour</option>
            <option value="24h">24-hour</option>
          </select>
        </Row>
      </div>
      <Button type="submit" disabled={pending}>
        Save changes
      </Button>
      <p
        role="status"
        className={
          notice
            ? "fixed bottom-[92px] left-1/2 z-20 -translate-x-1/2 rounded-md bg-foreground px-3.5 py-2 text-sm text-primary-foreground"
            : "sr-only"
        }
      >
        {notice}
      </p>
    </form>
  );
}
