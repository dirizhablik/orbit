"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { serverEnv } from "@/infrastructure/config/server-env";
import { createServerSupabase } from "@/infrastructure/supabase/server";

export type SendMagicLinkResult = { ok: true } | { ok: false; message: string };

/**
 * The redirect origin is SITE_URL (required outside development), never request headers
 * an attacker could set. Only in development without SITE_URL do we fall back to the request.
 */
async function redirectOrigin(): Promise<string | null> {
  const { SITE_URL } = serverEnv();
  if (SITE_URL) return new URL(SITE_URL).origin;
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("host");
  return host ? `http://${host}` : null;
}

export async function sendMagicLink(formData: FormData): Promise<SendMagicLinkResult> {
  const email = z.email().safeParse(formData.get("email"));
  if (!email.success) return { ok: false, message: "Enter a valid email address." };

  const origin = await redirectOrigin();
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
