"use client";

import { Button } from "@/components/ui/button";

function digestOf(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "digest" in error) {
    return typeof error.digest === "string" ? error.digest : null;
  }
  return null;
}

/**
 * Route-level error boundary. Shows only the opaque `digest` (which server
 * logs can be correlated with), never the error message, which may contain
 * internal details.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = digestOf(error);
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center"
    >
      <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        The page could not be displayed. Try again, and if it keeps happening, share the reference
        below.
      </p>
      {digest ? (
        <code className="rounded bg-muted px-2 py-1 font-mono text-xs">{digest}</code>
      ) : null}
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}
