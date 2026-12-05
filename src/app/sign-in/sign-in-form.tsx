"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { Button } from "@/components/ui/button";
// eslint-disable-next-line no-restricted-imports, import/no-restricted-paths -- OAuth must start in the browser
import { createBrowserSupabase } from "@/infrastructure/supabase/browser";
import { sendMagicLink } from "./actions";

async function signInWithGoogle() {
  await createBrowserSupabase().auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/auth/callback`,
      scopes: "openid email profile", // identity only; calendar scopes come later
    },
  });
}

const noop = () => () => {};

export function SignInForm() {
  // False on the server and until hydration: before then a click would do nothing (CSP blocks the form action).
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onSubmit(formData: FormData) {
    startTransition(async () => {
      const result = await sendMagicLink(formData);
      setSent(result.ok);
      setError(result.ok ? null : result.message);
    });
  }

  if (sent) return <p role="status">Check your email. The link signs you in on this device.</p>;

  return (
    <div className="flex flex-col gap-4">
      <Button
        variant="outline"
        size="lg"
        disabled={!hydrated}
        onClick={() => void signInWithGoogle()}
      >
        Continue with Google
      </Button>
      <form action={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <Button type="submit" size="lg" disabled={!hydrated || pending}>
          Email me a sign-in link
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
