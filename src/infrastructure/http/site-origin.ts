import type { NextRequest } from "next/server";
import { serverEnv } from "@/infrastructure/config/server-env";

/**
 * Origin for redirects. `next start --hostname 127.0.0.1` reports `localhost` in
 * `request.nextUrl`, which would drop the session cookie's host, so SITE_URL wins when set.
 */
export function siteOrigin(request: NextRequest): string {
  const { SITE_URL } = serverEnv();
  return SITE_URL ? new URL(SITE_URL).origin : request.nextUrl.origin;
}
