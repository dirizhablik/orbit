"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { createServerSupabase } from "@/infrastructure/supabase/server";

export type SendMagicLinkResult = { ok: true } | { ok: false; message: string };

/** Origin comes from the request's own headers: a server action POST always carries `origin`. */
async function requestOrigin(): Promise<string | null> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return null;
  return `${h.get("x-forwarded-proto") ?? "http"}://${host}`;
}

export async function sendMagicLink(formData: FormData): Promise<SendMagicLinkResult> {
  const email = z.email().safeParse(formData.get("email"));
  if (!email.success) return { ok: false, message: "Enter a valid email address." };

  const origin = await requestOrigin();
  if (!origin) return { ok: false, message: "Something went wrong. Try again." };

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.signInWithOtp({
    email: email.data,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });
  if (!error) return { ok: true };
  if (error.status === 429 || error.code === "over_email_send_rate_limit")
    return { ok: false, message: "Too many tries. Wait a minute and try again." };
  return { ok: false, message: "Could not send the link. Try again." };
}
