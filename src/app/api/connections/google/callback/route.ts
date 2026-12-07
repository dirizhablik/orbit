import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { integrationDeps } from "@/app/(app)/data";
import { getActor } from "@/infrastructure/auth/get-actor";
import { siteOrigin } from "@/infrastructure/http/site-origin";
import { logger } from "@/infrastructure/logging/server-logger";
import { completeGoogleConnect } from "@/modules/integrations/application/connect";
import { IntegrationError } from "@/modules/integrations/application/ports";
import { InstantSchema } from "@/modules/shared/domain";
import {
  googleRedirectUri,
  OAUTH_COOKIE,
  OAUTH_COOKIE_PATH,
  OAuthCookieSchema,
} from "../oauth-cookie";

const settings = (query: string) => `/settings/connections?${query}`;

/** Google's redirect back. Only fixed codes reach the URL; `code` and Google's messages never do. */
export async function GET(request: NextRequest) {
  const origin = siteOrigin(request);
  const response = NextResponse.redirect(new URL(await connect(request, origin), origin));
  // Single use: cleared whatever the outcome.
  response.cookies.set(OAUTH_COOKIE, "", { path: OAUTH_COOKIE_PATH, maxAge: 0 });
  return response;
}

/** Returns the path to redirect to. */
async function connect(request: NextRequest, origin: string): Promise<string> {
  const query = request.nextUrl.searchParams;
  const saved = readCookie(request.cookies.get(OAUTH_COOKIE)?.value);
  const state = query.get("state");
  if (!saved || state === null || !sameSecret(state, saved.state)) {
    return settings("error=google_state");
  }
  const code = query.get("code");
  if (query.has("error") || !code) return settings("error=google_denied");

  const actor = await getActor();
  if (!actor) return "/sign-in";
  if (actor.userId !== saved.userId) return settings("error=google_state");

  try {
    await completeGoogleConnect(
      actor,
      { code, verifier: saved.verifier, redirectUri: googleRedirectUri(origin) },
      await integrationDeps(),
      InstantSchema.parse(new Date().toISOString()),
    );
    return settings("picked=google");
  } catch (error) {
    if (error instanceof IntegrationError) return settings(`error=${error.code}`);
    const errorCode =
      error instanceof Error && "code" in error && typeof error.code === "string"
        ? error.code
        : "unknown";
    logger().error("integrations.google_connect_failed", { userId: actor.userId, code: errorCode });
    return settings("error=connect_failed");
  }
}

function readCookie(value: string | undefined) {
  if (value === undefined) return null;
  try {
    const parsed = OAuthCookieSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
