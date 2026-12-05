import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/infrastructure/http/csp";

// Not importing serverEnv(): it is `server-only`, so the proxy reads the two public vars directly.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export async function proxy(request: NextRequest) {
  const refreshed: { name: string; value: string; options: object }[] = [];
  let cacheHeaders: Record<string, string> = {};

  if (supabaseUrl && supabaseKey) {
    const supabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          cacheHeaders = headers; // Cache-Control etc.: keep refreshed-session responses out of shared caches
          for (const c of cookiesToSet) {
            request.cookies.set(c.name, c.value); // so this request's render sees the new session
            refreshed.push(c);
          }
        },
      },
    });
    await supabase.auth.getClaims(); // refreshes an expiring session; authorization happens in getActor()
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development", supabaseUrl });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const { name, value, options } of refreshed) response.cookies.set(name, value, options);
  for (const [k, v] of Object.entries(cacheHeaders)) response.headers.set(k, v);
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:woff2?|ttf|otf)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
