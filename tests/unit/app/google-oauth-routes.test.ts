import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "@/modules/integrations/application/ports";
import type { Actor } from "@/modules/shared/application";
import type { UserId } from "@/modules/shared/domain";

vi.mock("server-only", () => ({}));

const env: Record<string, string | undefined> = {};
vi.mock("@/infrastructure/config/server-env", () => ({ serverEnv: () => env }));

const getActor = vi.fn<() => Promise<Actor | null>>();
vi.mock("@/infrastructure/auth/get-actor", () => ({ getActor: () => getActor() }));

const fakeDeps = { marker: "deps" };
const integrationDeps = vi.fn();
vi.mock("@/app/(app)/data", () => ({ integrationDeps: () => integrationDeps() }));

const completeGoogleConnect = vi.fn();
vi.mock("@/modules/integrations/application/connect", () => ({
  completeGoogleConnect: (...args: unknown[]) => completeGoogleConnect(...args),
}));

const logError = vi.fn();
vi.mock("@/infrastructure/logging/server-logger", () => ({
  logger: () => ({ error: (...args: unknown[]) => logError(...args) }),
}));

import { GET as callback } from "@/app/api/connections/google/callback/route";
import { GET as start } from "@/app/api/connections/google/start/route";

const COOKIE = "orbit_google_oauth";
const actor: Actor = { kind: "user", userId: "11111111-1111-4111-8111-111111111111" as UserId };
const location = (res: Response) => new URL(res.headers.get("location")!);
const pathAndQuery = (res: Response) => location(res).pathname + location(res).search;

const startRequest = () => new NextRequest("http://localhost:3000/api/connections/google/start");
function callbackRequest(qs: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000/api/connections/google/callback${qs}`, {
    headers: cookie === undefined ? {} : { cookie: `${COOKIE}=${encodeURIComponent(cookie)}` },
  });
}
const goodCookie = JSON.stringify({
  state: "state-1",
  verifier: "verifier-1",
  userId: actor.userId,
});

function expectCookieCleared(res: Awaited<ReturnType<typeof callback>>) {
  const cleared = res.cookies.get(COOKIE);
  expect(cleared?.value).toBe("");
  expect(cleared?.maxAge).toBe(0);
  expect(cleared?.path).toBe("/api/connections/google");
}

beforeEach(() => {
  Object.assign(env, {
    APP_ENV: "production",
    GOOGLE_OAUTH_CLIENT_ID: "client-1",
    GOOGLE_OAUTH_CLIENT_SECRET: "secret-1",
    TOKEN_ENCRYPTION_KEY: "key",
  });
  getActor.mockResolvedValue(actor);
  integrationDeps.mockResolvedValue(fakeDeps);
});

afterEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  vi.resetAllMocks();
});

describe("GET /api/connections/google/start", () => {
  it("start without a session goes to sign-in", async () => {
    getActor.mockResolvedValue(null);
    const res = await start(startRequest());
    expect(res.status).toBe(307);
    expect(pathAndQuery(res)).toBe("/sign-in");
    expect(res.cookies.get(COOKIE)).toBeUndefined();
  });

  it("start sets the cookie and redirects with S256 challenge and both read-only scopes", async () => {
    const res = await start(startRequest());
    expect(res.status).toBe(307);

    const cookie = res.cookies.get(COOKIE)!;
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/api/connections/google",
      maxAge: 600,
    });
    const { state, verifier, userId } = JSON.parse(cookie.value) as {
      state: string;
      verifier: string;
      userId: string;
    };
    expect(userId).toBe(actor.userId);

    const url = location(res);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-1",
      redirect_uri: "http://localhost:3000/api/connections/google/callback",
      response_type: "code",
      scope:
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
  });

  it("start builds the redirect uri from SITE_URL and drops secure in development", async () => {
    Object.assign(env, { APP_ENV: "development", SITE_URL: "http://127.0.0.1:3100" });
    const res = await start(startRequest());
    expect(location(res).searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:3100/api/connections/google/callback",
    );
    expect(res.cookies.get(COOKIE)?.secure).toBeFalsy();
  });

  it("start without Google credentials redirects with google_not_configured", async () => {
    delete env.GOOGLE_OAUTH_CLIENT_SECRET;
    const res = await start(startRequest());
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_not_configured");
    expect(res.cookies.get(COOKIE)).toBeUndefined();
  });
});

describe("GET /api/connections/google/callback", () => {
  it("callback with a mismatched state redirects with google_state and connects nothing", async () => {
    for (const res of [
      await callback(callbackRequest("?state=state-2&code=c", goodCookie)),
      await callback(callbackRequest("?state=state-1x&code=c", goodCookie)),
      await callback(callbackRequest("?code=c", goodCookie)),
      await callback(callbackRequest("?state=state-1&code=c")),
      await callback(callbackRequest("?state=state-1&code=c", "not json")),
      await callback(
        callbackRequest(
          "?state=state-1&code=c",
          JSON.stringify({ state: "state-1", verifier: "verifier-1" }),
        ),
      ),
    ]) {
      expect(pathAndQuery(res)).toBe("/settings/connections?error=google_state");
      expectCookieCleared(res);
    }
    expect(completeGoogleConnect).not.toHaveBeenCalled();
  });

  it("callback with error=access_denied redirects with google_denied", async () => {
    const res = await callback(
      callbackRequest("?state=state-1&error=access_denied&error_description=secret", goodCookie),
    );
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_denied");
    expectCookieCleared(res);
    expect(completeGoogleConnect).not.toHaveBeenCalled();
  });

  it("callback without a session goes to sign-in", async () => {
    getActor.mockResolvedValue(null);
    const res = await callback(callbackRequest("?state=state-1&code=c", goodCookie));
    expect(pathAndQuery(res)).toBe("/sign-in");
    expectCookieCleared(res);
    expect(completeGoogleConnect).not.toHaveBeenCalled();
  });

  it("callback for a different signed-in user than the one who started redirects with google_state", async () => {
    getActor.mockResolvedValue({
      kind: "user",
      userId: "22222222-2222-4222-8222-222222222222" as UserId,
    });
    const res = await callback(callbackRequest("?state=state-1&code=c", goodCookie));
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_state");
    expectCookieCleared(res);
    expect(completeGoogleConnect).not.toHaveBeenCalled();
  });

  it("callback success redirects to picked=google", async () => {
    env.SITE_URL = "http://127.0.0.1:3100";
    completeGoogleConnect.mockResolvedValue({});
    const res = await callback(callbackRequest("?state=state-1&code=code-1", goodCookie));

    expect(location(res).href).toBe("http://127.0.0.1:3100/settings/connections?picked=google");
    expectCookieCleared(res);
    expect(completeGoogleConnect).toHaveBeenCalledWith(
      actor,
      {
        code: "code-1",
        verifier: "verifier-1",
        redirectUri: "http://127.0.0.1:3100/api/connections/google/callback",
      },
      fakeDeps,
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    );
  });

  it("callback turns an IntegrationError into its code and anything else into connect_failed", async () => {
    completeGoogleConnect.mockRejectedValueOnce(new IntegrationError("google_denied"));
    let res = await callback(callbackRequest("?state=state-1&code=c", goodCookie));
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_denied");
    expectCookieCleared(res);

    integrationDeps.mockRejectedValueOnce(new IntegrationError("google_not_configured"));
    res = await callback(callbackRequest("?state=state-1&code=c", goodCookie));
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_not_configured");

    completeGoogleConnect.mockRejectedValueOnce(new Error("token=abc storage exploded"));
    res = await callback(callbackRequest("?state=state-1&code=c", goodCookie));
    expect(pathAndQuery(res)).toBe("/settings/connections?error=connect_failed");
    expectCookieCleared(res);
    expect(logError).toHaveBeenCalledWith("integrations.google_connect_failed", {
      userId: actor.userId,
      code: "unknown",
    });
  });

  it("callback without a code redirects with google_denied", async () => {
    const res = await callback(callbackRequest("?state=state-1", goodCookie));
    expect(pathAndQuery(res)).toBe("/settings/connections?error=google_denied");
    expect(completeGoogleConnect).not.toHaveBeenCalled();
  });
});
