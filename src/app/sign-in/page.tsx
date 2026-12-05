import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

async function Notice({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  const params = await searchParams;
  const message =
    params.error === "link_expired"
      ? "That link has expired. Send a new one."
      : params.deleted === "1"
        ? "Your account and all its data are deleted."
        : null;
  return message ? (
    <p role="status" className="text-sm text-muted-foreground">
      {message}
    </p>
  ) : null;
}

export default function SignInPage(props: PageProps<"/sign-in">) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      <h1 className="text-2xl font-semibold">Sign in to Orbit</h1>
      <Suspense>
        <Notice searchParams={props.searchParams} />
      </Suspense>
      <SignInForm />
    </main>
  );
}
