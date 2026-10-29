"use client";

import { errorDigest } from "@/lib/error-digest";
import "./globals.css";

/**
 * Last-resort boundary for errors thrown by the root layout itself, which
 * `(app)/error.tsx` cannot catch. It replaces the root layout while active,
 * so it renders its own <html> and <body>, and deliberately avoids providers
 * and components that might be what failed.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = errorDigest(error);
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground">
        <h1 className="text-xl font-semibold tracking-tight">Orbit couldn’t load</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          Something went wrong while starting the app. Try again in a moment.
        </p>
        {digest ? (
          <code className="rounded bg-muted px-2 py-1 font-mono text-xs">{digest}</code>
        ) : null}
        <button
          type="button"
          onClick={retry}
          className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
        >
          Try again
        </button>
      </body>
    </html>
  );
}
