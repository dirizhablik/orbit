"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import {
  disconnectAction,
  syncNowAction,
  type ConnectionActionResult,
} from "@/app/(app)/settings/connections-actions";
import { Button } from "@/components/ui/button";
import type { ConnectionView } from "@/modules/integrations/application/views";
import type { Provider } from "@/modules/integrations/domain";
import type { Instant, LifeAreaId } from "@/modules/shared/domain";
import { cn } from "@/lib/utils";
import { CalendarPicker } from "./calendar-picker";
import { CanvasForm } from "./canvas-form";
import { connectionErrorMessage } from "./connection-errors";

const GOOGLE_START = "/api/connections/google/start";
const DISCONNECT_COPY =
  "Orbit stops syncing, deletes its access, and removes the events it brought in.";

const PROVIDERS = {
  google: {
    name: "Google Calendar",
    pitch: "Brings in events from the calendars you pick.",
    can: ["See events on the calendars you pick."],
    cant: [
      "See calendars you didn't pick",
      "Change or delete anything in Google Calendar",
      "Read your email",
    ],
  },
  canvas: {
    name: "Canvas",
    pitch: "Brings in assignments, due dates and course events.",
    can: ["See assignments, due dates and course events from your calendar feed."],
    cant: ["Submit or change your work", "See grades or messages", "Post anything for you"],
  },
} as const;

const noop = () => () => {};

/** "3 min", "2 hr", "4 days": rounded, never under a minute. */
function elapsed(from: Instant, now: Instant): string {
  const min = Math.max(1, Math.round((Date.parse(now) - Date.parse(from)) / 60_000));
  if (min < 60) return `${min} min`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr`;
  const days = Math.round(hr / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function statusOf(c: ConnectionView, now: Instant): { text: string; ok: boolean } {
  if (c.status === "needs_reauth") {
    return {
      text: connectionErrorMessage(
        c.provider === "google" ? "google_reauth" : (c.lastErrorCode ?? ""),
      ),
      ok: false,
    };
  }
  if (c.lastErrorCode) return { text: connectionErrorMessage(c.lastErrorCode), ok: false };
  if (c.lastSyncedAt === null)
    return { text: "Connected. The first sync is on its way.", ok: true };
  let text = `Synced ${elapsed(c.lastSyncedAt, now)} ago.`;
  if (c.provider === "google") {
    const n = c.sources.filter((s) => s.included).length;
    text += ` ${n} ${n === 1 ? "calendar" : "calendars"}.`;
  }
  return { text, ok: true };
}

function Row({
  provider,
  connection,
  now,
  actions,
  children,
}: {
  provider: Provider;
  connection: ConnectionView | undefined;
  now: Instant;
  actions: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { name, pitch, can, cant } = PROVIDERS[provider];
  const status = connection ? statusOf(connection, now) : null;
  const titleId = `${provider}-title`;
  return (
    <section aria-labelledby={titleId} className="border-t px-4 py-3.5 first:border-t-0">
      <div className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 max-[760px]:grid-cols-[36px_minmax(0,1fr)]">
        <span
          aria-hidden="true"
          className="grid size-9 place-items-center rounded-[9px] bg-background text-[15px] font-semibold ring-1 ring-border ring-inset"
        >
          {name[0]}
        </span>
        <div className="min-w-0">
          <h3 id={titleId} className="text-sm font-semibold">
            {name}
          </h3>
          <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            {status && (
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 flex-none rounded-full",
                  status.ok ? "bg-success" : "bg-destructive",
                )}
              />
            )}
            {status ? status.text : `Not connected. ${pitch}`}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2 max-[760px]:col-span-2 max-[760px]:justify-start">
          {actions}
        </div>
      </div>
      <div className="mt-3 ml-12 grid grid-cols-2 gap-x-6 gap-y-1 text-[13.5px] max-[760px]:ml-0 max-[760px]:grid-cols-1">
        <div>
          <h4 className="mb-1 text-[12.5px] font-semibold text-muted-foreground">Orbit can</h4>
          <ul>
            {can.map((item) => (
              <li key={item} className="flex gap-2 py-0.5">
                <span aria-hidden="true" className="w-3 flex-none font-semibold text-success">
                  ✓
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 text-[12.5px] font-semibold text-muted-foreground">
            Orbit can&apos;t
          </h4>
          <ul>
            {cant.map((item) => (
              <li key={item} className="flex gap-2 py-0.5">
                <span aria-hidden="true" className="w-3 flex-none font-semibold text-faint">
                  ✕
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {children}
    </section>
  );
}

function ConfirmDisconnect({
  provider,
  onResult,
  onClose,
}: {
  provider: Provider;
  onResult: (result: ConnectionActionResult) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    // The native modal gives focus trapping, Escape and an inert page for free.
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="disconnect-title"
      onClose={onClose}
      className="m-auto w-[min(480px,calc(100%-32px))] rounded-[14px] bg-card p-6 text-foreground shadow-2xl backdrop:bg-foreground/30"
    >
      <h2 id="disconnect-title" className="mb-1.5 text-xl font-semibold tracking-tight">
        Disconnect {PROVIDERS[provider].name}?
      </h2>
      <p className="text-sm text-muted-foreground">{DISCONNECT_COPY}</p>
      <form
        action={(formData) =>
          start(async () => {
            const result = await disconnectAction(formData);
            // close() returns focus to the Disconnect button and fires onClose; the modal must be
            // gone before a failure shows, or the alert region sits behind it.
            ref.current?.close();
            onResult(result);
          })
        }
        className="mt-5 flex justify-end gap-2"
      >
        <input type="hidden" name="provider" value={provider} />
        <Button type="button" variant="ghost" onClick={() => ref.current?.close()}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          Disconnect
        </Button>
      </form>
    </dialog>
  );
}

export function ConnectionsPanel({
  connections,
  areas,
  now,
  errorMessage,
  picked,
}: {
  connections: ConnectionView[];
  areas: { id: LifeAreaId; name: string }[];
  now: Instant;
  /** Copy for `?error=`, mapped on the server so the raw value never reaches the browser. */
  errorMessage: string | null;
  picked: boolean;
}) {
  // Before hydration a click would do nothing (CSP blocks the form action).
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [pending, start] = useTransition();
  const [message, setMessage] = useState(errorMessage ?? "");
  const google = connections.find((c) => c.provider === "google");
  const canvas = connections.find((c) => c.provider === "canvas");
  const [pickerOpen, setPickerOpen] = useState(picked && google !== undefined);
  const [canvasFormOpen, setCanvasFormOpen] = useState(false);
  const [confirming, setConfirming] = useState<Provider | null>(null);
  const busy = !hydrated || pending;

  /** Shows a failure in the alert region; true when the action worked. */
  function report(result: ConnectionActionResult): boolean {
    setMessage(result.ok ? "" : result.message);
    return result.ok;
  }

  // Both rows can show these at once, so the accessible names say which provider.
  const syncButton = (provider: Provider) => (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`Sync now, ${PROVIDERS[provider].name}`}
      onClick={() => start(async () => void report(await syncNowAction()))}
    >
      Sync now
    </Button>
  );
  const disconnectButton = (provider: Provider) => (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`Disconnect, ${PROVIDERS[provider].name}`}
      onClick={() => setConfirming(provider)}
    >
      Disconnect
    </Button>
  );

  let googleActions: React.ReactNode;
  if (!google) {
    googleActions = (
      <Button size="sm" asChild>
        {/* A plain link: the route handler redirects to Google's consent page. */}
        <a href={GOOGLE_START} aria-label="Connect Google Calendar">
          Connect
        </a>
      </Button>
    );
  } else if (google.status === "needs_reauth") {
    googleActions = (
      <>
        <Button size="sm" asChild>
          <a href={GOOGLE_START}>Reconnect Google Calendar</a>
        </Button>
        {disconnectButton("google")}
      </>
    );
  } else {
    googleActions = (
      <>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={pickerOpen}
          disabled={!hydrated}
          onClick={() => setPickerOpen((open) => !open)}
        >
          Choose calendars
        </Button>
        {syncButton("google")}
        {disconnectButton("google")}
      </>
    );
  }

  const canvasActions = canvas ? (
    <>
      {syncButton("canvas")}
      {disconnectButton("canvas")}
    </>
  ) : (
    !canvasFormOpen && (
      <Button
        size="sm"
        disabled={!hydrated}
        aria-label="Connect Canvas"
        onClick={() => setCanvasFormOpen(true)}
      >
        Connect
      </Button>
    )
  );

  return (
    <section>
      <h2 className="mb-1.5 text-xl font-semibold tracking-tight">Connections</h2>
      <p className="mb-5 max-w-[62ch] text-sm text-muted-foreground">
        Bring your calendars into Orbit. Each one shows what Orbit can and can&apos;t do with it.
      </p>
      <p
        role="alert"
        className={
          message
            ? "mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
            : "sr-only"
        }
      >
        {message}
      </p>
      <div className="rounded-xl border bg-card">
        <Row provider="google" connection={google} now={now} actions={googleActions}>
          {google && pickerOpen && google.status !== "needs_reauth" && (
            <CalendarPicker
              sources={google.sources}
              areas={areas}
              onResult={(result) => report(result) && setPickerOpen(false)}
            />
          )}
        </Row>
        <Row provider="canvas" connection={canvas} now={now} actions={canvasActions}>
          {!canvas && canvasFormOpen && (
            <CanvasForm
              onResult={(result) => report(result) && setCanvasFormOpen(false)}
              onCancel={() => setCanvasFormOpen(false)}
            />
          )}
        </Row>
      </div>
      {confirming && (
        <ConfirmDisconnect
          provider={confirming}
          onClose={() => setConfirming(null)}
          onResult={report}
        />
      )}
    </section>
  );
}
