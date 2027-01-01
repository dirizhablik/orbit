"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { confirmDeleteAccount, saveAskOrbitAi } from "@/app/(app)/settings/actions";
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

/** What the switch's hint says; the provider name and training promise come from server config. */
function aiHint(ai: { providerName: string; noTraining: boolean } | null, on: boolean): string {
  if (!ai) return "AI isn't set up.";
  if (!on) return "Ask Orbit still answers the questions it knows, without AI.";
  return `When you ask, Orbit sends your question, the last week of your chat with Orbit, and this week and the next two (event and task titles, times and areas, your routine, habits and hours per area) to ${ai.providerName}. Titles go as you wrote them, so a name in a title like "Dinner with Sam" goes too. Notes, places, attendees and your People list are never sent. Your chat with Orbit is saved to your account until you clear it.${ai.noTraining ? " It isn't used to train models." : ""}`;
}

export function PrivacyPanel({
  ai,
  askOrbitAi,
}: {
  ai: { providerName: string; noTraining: boolean } | null;
  askOrbitAi: boolean;
}) {
  const [typed, setTyped] = useState("");
  const [aiOn, setAiOn] = useState(askOrbitAi);
  const [notice, setNotice] = useState("");
  const on = ai !== null && aiOn;
  // The last choice the server took, and the newest save: only its answer sets the switch.
  const saved = useRef(askOrbitAi);
  const latest = useRef(0);

  async function toggle(next: boolean) {
    setAiOn(next);
    const id = ++latest.current;
    let ok = false;
    try {
      ok = (await saveAskOrbitAi(next)).ok;
    } catch {
      // A thrown save (storage, sign-in, network) is a failed save, not a silent success.
    }
    if (ok) saved.current = next;
    if (id !== latest.current) return;
    // Never show a choice the server didn't take: "off" on screen must mean off.
    if (!ok) setAiOn(saved.current);
    setNotice(ok ? "Saved" : "Couldn't save. Try again.");
  }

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
        <Row title="Use AI for Ask Orbit" hint={aiHint(ai, on)}>
          <input
            type="checkbox"
            role="switch"
            aria-label="Use AI for Ask Orbit"
            checked={on}
            disabled={ai === null}
            onChange={(e) => void toggle(e.target.checked)}
            className="size-4"
          />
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
      <p role="status" className="mt-2 text-sm text-muted-foreground">
        {notice}
      </p>
    </section>
  );
}
