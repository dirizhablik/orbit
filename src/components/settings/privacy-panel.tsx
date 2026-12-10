"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { confirmDeleteAccount } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";

function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-5 border-t px-4 py-3 first:border-t-0 max-[760px]:grid-cols-1 max-[760px]:gap-2">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-0.5 max-w-[56ch] text-[13px] text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function DeleteButton({ confirmed }: { confirmed: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="destructive" disabled={!confirmed || pending}>
      Delete account
    </Button>
  );
}

export function PrivacyPanel() {
  const [typed, setTyped] = useState("");
  return (
    <section>
      <h2 className="mb-4 text-xl font-semibold tracking-tight">Data and privacy</h2>
      <div className="rounded-xl border bg-card">
        <Row
          title="Export your data"
          hint="Download everything Orbit stores about you as a JSON file."
        >
          {/* A plain GET: the response is an attachment, so the browser downloads it. */}
          <form action="/api/export" method="get">
            <Button type="submit" variant="outline">
              Download
            </Button>
          </form>
        </Row>
        <Row
          title="Walking times"
          hint="If this server has a maps key, Orbit sends only your Home address and the place text from your events (never titles) to openrouteservice.org to look up walking times."
        >
          <span />
        </Row>
        <Row
          title="Delete your account"
          hint="This deletes your account and everything in it. It can't be undone."
        >
          <form action={confirmDeleteAccount} className="flex items-center gap-2">
            <label htmlFor="confirmation" className="sr-only">
              Type delete to confirm
            </label>
            <input
              id="confirmation"
              name="confirmation"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type delete to confirm"
              autoComplete="off"
              className="h-8 w-48 rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <DeleteButton confirmed={typed.trim().toLowerCase() === "delete"} />
          </form>
        </Row>
      </div>
    </section>
  );
}
