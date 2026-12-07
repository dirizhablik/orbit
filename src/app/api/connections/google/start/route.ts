import { NextResponse, type NextRequest } from "next/server";
import { getActor } from "@/infrastructure/auth/get-actor";
import { serverEnv } from "@/infrastructure/config/server-env";
import { createPkcePair, randomState } from "@/infrastructure/google/pkce";
import { siteOrigin } from "@/infrastructure/http/site-origin";
import { GOOGLE_CALENDAR_V1_SCOPES } from "@/modules/integrations/domain";
import { googleRedirectUri, OAUTH_COOKIE, OAUTH_COOKIE_PATH } from "../oauth-cookie";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

/** Connect Google Calendar: remember state + PKCE verifier in a short cookie, then send to consent. */
export async function GET(request: NextRequest) {
  const origin = siteOrigin(request);
  const actor = await getActor();
  if (!actor) return NextResponse.redirect(new URL("/sign-in", origin));

  const env = serverEnv();
  if (!env.GOOGLE_OAUTH_CLIENT_ID || !env.GOOGLE_OAUTH_CLIENT_SECRET) {
    return NextResponse.redirect(
      new URL("/settings/connections?error=google_not_configured", origin),
    );
  }

  const state = randomState();
  const { verifier, challenge } = createPkcePair();
  const consent = new URL(GOOGLE_AUTH_URL);
  consent.search = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID,
    redirect_uri: googleRedirectUri(origin),
    response_type: "code",
    scope: GOOGLE_CALENDAR_V1_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  const response = NextResponse.redirect(consent);
  response.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, verifier, userId: actor.userId }), {
    httpOnly: true,
    secure: env.APP_ENV !== "development",
    sameSite: "lax",
    path: OAUTH_COOKIE_PATH,
    maxAge: 600,
  });
  return response;
}
