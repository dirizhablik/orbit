import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { FetchGoogleCalendarClient } from "@/infrastructure/google/google-calendar-client";
import { IntegrationError } from "@/modules/integrations/application/ports";
import type { Instant } from "@/modules/shared/domain";

type Call = { url: string; init: RequestInit };

function stubFetch(...responses: Array<Response | Error>) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return next;
  };
  const client = new FetchGoogleCalendarClient("client-1", "secret-1", fetchImpl as typeof fetch);
  return { client, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const form = (call: Call) => call.init.body as URLSearchParams;
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(IntegrationError);
  return (error as IntegrationError).code;
}

const SCOPE =
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly";

const window = {
  timeMin: "2026-10-10T00:00:00.000Z" as Instant,
  timeMax: "2027-06-05T00:00:00.000Z" as Instant,
};

describe("FetchGoogleCalendarClient", () => {
  it("exchanges a code with the verifier and client secret", async () => {
    const { client, calls } = stubFetch(
      json({ access_token: "a1", refresh_token: "r1", expires_in: 3599, scope: SCOPE }),
    );
    const result = await client.exchangeCode("code-1", "verifier-1", "https://orbit.test/cb");

    expect(result).toEqual({ refreshToken: "r1", email: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0]!.init.method).toBe("POST");
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: "https://orbit.test/cb",
      client_id: "client-1",
      client_secret: "secret-1",
    });
  });

  it("reads the email from id_token claims when present", async () => {
    const claims = Buffer.from(JSON.stringify({ email: "sam@example.com" })).toString("base64url");
    const { client } = stubFetch(
      json({ access_token: "a1", refresh_token: "r1", id_token: `h.${claims}.s`, scope: SCOPE }),
    );
    expect((await client.exchangeCode("c", "v", "https://orbit.test/cb")).email).toBe(
      "sam@example.com",
    );
  });

  it("a token response without a refresh token throws google_denied", async () => {
    const { client } = stubFetch(json({ access_token: "a1", scope: SCOPE }));
    expect(await codeOf(client.exchangeCode("c", "v", "https://orbit.test/cb"))).toBe(
      "google_denied",
    );
  });

  it("a token response missing a granted read-only scope throws google_scope_missing", async () => {
    for (const scope of [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly openid",
      undefined,
    ]) {
      const { client } = stubFetch(json({ access_token: "a1", refresh_token: "r1", scope }));
      expect(await codeOf(client.exchangeCode("c", "v", "https://orbit.test/cb"))).toBe(
        "google_scope_missing",
      );
    }
  });

  it("mints an access token from the refresh token", async () => {
    const { client, calls } = stubFetch(json({ access_token: "a2", expires_in: 3599 }));
    expect(await client.accessToken("r1")).toBe("a2");
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "r1",
      client_id: "client-1",
      client_secret: "secret-1",
    });
  });

  it("pages through events and returns nextSyncToken", async () => {
    const { client, calls } = stubFetch(
      json({ items: [{ id: "e1" }], nextPageToken: "p2" }),
      json({ items: [{ id: "e2" }], nextSyncToken: "sync-9" }),
    );
    const result = await client.listEvents("a1", "team@group.calendar.google.com", window);

    expect(result).toEqual({ items: [{ id: "e1" }, { id: "e2" }], nextSyncToken: "sync-9" });
    expect(calls).toHaveLength(2);
    const [first, second] = calls.map((c) => new URL(c.url));
    expect(first!.origin + first!.pathname).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/team%40group.calendar.google.com/events",
    );
    expect(first!.searchParams.get("singleEvents")).toBe("false");
    expect(first!.searchParams.get("maxResults")).toBe("2500");
    expect(first!.searchParams.get("timeMin")).toBe(window.timeMin);
    expect(first!.searchParams.get("timeMax")).toBe(window.timeMax);
    expect(first!.searchParams.has("pageToken")).toBe(false);
    expect(second!.searchParams.get("pageToken")).toBe("p2");
    expect(second!.searchParams.get("timeMin")).toBe(window.timeMin);
    expect(header(calls[0]!, "authorization")).toBe("Bearer a1");
  });

  it("lists the instances of one event, paging, with the window", async () => {
    const { client, calls } = stubFetch(
      json({ items: [{ id: "i1" }], nextPageToken: "p2" }),
      json({ items: [{ id: "i2" }] }),
    );
    const result = await client.listInstances(
      "a1",
      "team@group.calendar.google.com",
      "ev/1",
      window,
    );

    expect(result).toEqual([{ id: "i1" }, { id: "i2" }]);
    const [first, second] = calls.map((c) => new URL(c.url));
    expect(first!.origin + first!.pathname).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/team%40group.calendar.google.com/events/ev%2F1/instances",
    );
    expect(first!.searchParams.get("timeMin")).toBe(window.timeMin);
    expect(first!.searchParams.get("timeMax")).toBe(window.timeMax);
    expect(second!.searchParams.get("pageToken")).toBe("p2");
    expect(header(calls[0]!, "authorization")).toBe("Bearer a1");
  });

  it("an incremental listing sends the sync token and no window", async () => {
    const { client, calls } = stubFetch(json({ items: [], nextSyncToken: "sync-10" }));
    const result = await client.listEvents("a1", "primary", { syncToken: "sync-9" });

    expect(result).toEqual({ items: [], nextSyncToken: "sync-10" });
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("syncToken")).toBe("sync-9");
    expect(url.searchParams.has("timeMin")).toBe(false);
    expect(url.searchParams.get("singleEvents")).toBe("false");
  });

  it("a failing later page throws instead of returning a partial listing", async () => {
    const { client } = stubFetch(
      json({ items: [{ id: "e1" }], nextPageToken: "p2" }),
      json({}, 503),
    );
    expect(await codeOf(client.listEvents("a1", "primary", window))).toBe("google_unavailable");
  });

  it("a repeated page token stops with google_unavailable", async () => {
    const { client, calls } = stubFetch(
      json({ items: [], nextPageToken: "p2" }),
      json({ items: [], nextPageToken: "p2" }),
    );
    expect(await codeOf(client.listEvents("a1", "primary", window))).toBe("google_unavailable");
    expect(calls).toHaveLength(2);

    const calendars = stubFetch(
      json({ items: [], nextPageToken: "c2" }),
      json({ items: [], nextPageToken: "c2" }),
    );
    expect(await codeOf(calendars.client.listCalendars("a1"))).toBe("google_unavailable");
    expect(calendars.calls).toHaveLength(2);
  });

  it("paging stops with google_unavailable after 100 pages", async () => {
    const pages = Array.from({ length: 101 }, (_, i) =>
      json({ items: [], nextPageToken: `p${i + 1}` }),
    );
    const { client, calls } = stubFetch(...pages);
    expect(await codeOf(client.listEvents("a1", "primary", window))).toBe("google_unavailable");
    expect(calls).toHaveLength(100);
  });

  it("a last page without nextSyncToken throws", async () => {
    const { client } = stubFetch(json({ items: [{ id: "e1" }] }));
    expect(await codeOf(client.listEvents("a1", "primary", window))).toBe("google_unavailable");
  });

  it("lists calendars across pages with their zone, colour and primary flag", async () => {
    const { client, calls } = stubFetch(
      json({
        items: [
          {
            id: "me@example.com",
            summary: "Me",
            primary: true,
            backgroundColor: "#9fc6e7",
            timeZone: "America/New_York",
          },
        ],
        nextPageToken: "p2",
      }),
      json({
        items: [{ id: "team", summary: "Team", summaryOverride: "Work", timeZone: "Europe/Paris" }],
      }),
    );
    expect(await client.listCalendars("a1")).toEqual([
      {
        externalId: "me@example.com",
        name: "Me",
        color: "#9fc6e7",
        primary: true,
        timeZone: "America/New_York",
      },
      { externalId: "team", name: "Work", color: null, primary: false, timeZone: "Europe/Paris" },
    ]);
    expect(calls[0]!.url).toBe("https://www.googleapis.com/calendar/v3/users/me/calendarList");
    expect(new URL(calls[1]!.url).searchParams.get("pageToken")).toBe("p2");
    expect(header(calls[1]!, "authorization")).toBe("Bearer a1");
  });

  it("maps invalid_grant, 410, 429 and 503 to their codes", async () => {
    const run = (response: Response | Error) =>
      codeOf(stubFetch(response).client.listEvents("a1", "primary", { syncToken: "s" }));

    expect(
      await codeOf(
        stubFetch(json({ error: "invalid_grant" }, 400)).client.accessToken("revoked-token"),
      ),
    ).toBe("google_reauth");
    // An API 401 is the user's grant; a token-endpoint 401 is our client credentials.
    expect(await run(json({ error: { code: 401 } }, 401))).toBe("google_reauth");
    expect(
      await codeOf(stubFetch(json({ error: "invalid_client" }, 401)).client.accessToken("r1")),
    ).toBe("google_unavailable");
    expect(
      await codeOf(
        stubFetch(json({ error: "invalid_client" }, 401)).client.exchangeCode(
          "c",
          "v",
          "https://orbit.test/cb",
        ),
      ),
    ).toBe("google_unavailable");
    expect(await run(json({ error: { code: 410 } }, 410))).toBe("google_sync_token_expired");
    expect(await run(json({ error: { code: 429 } }, 429))).toBe("google_rate_limited");
    expect(await run(json({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }, 403))).toBe(
      "google_rate_limited",
    );
    expect(await run(json({}, 503))).toBe("google_unavailable");
    expect(await run(new TypeError("fetch failed"))).toBe("google_unavailable");
    expect(await run(new Response("<html>", { status: 200 }))).toBe("google_unavailable");
  });

  it("a calendar deleted or unshared at Google is google_calendar_gone, for that calendar only", async () => {
    const run = (response: Response) =>
      codeOf(stubFetch(response).client.listEvents("a1", "old-cal", window));
    expect(await run(json({ error: { code: 404 } }, 404))).toBe("google_calendar_gone");
    expect(await run(json({ error: { errors: [{ reason: "notFound" }] } }, 403))).toBe(
      "google_calendar_gone",
    );
    expect(await run(json({ error: { errors: [{ reason: "forbidden" }] } }, 403))).toBe(
      "google_calendar_gone",
    );
    // A rate limit is still a rate limit, and the calendar list itself is never "gone".
    expect(await run(json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, 403))).toBe(
      "google_rate_limited",
    );
    expect(
      await run(json({ error: { errors: [{ reason: "insufficientPermissions" }] } }, 403)),
    ).toBe("google_unavailable");
    expect(await codeOf(stubFetch(json({}, 404)).client.listCalendars("a1"))).toBe(
      "google_unavailable",
    );
  });

  it("revoke posts the token", async () => {
    const { client, calls } = stubFetch(new Response(null, { status: 200 }));
    await client.revoke("r1");

    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/revoke");
    expect(calls[0]!.init.method).toBe("POST");
    expect(form(calls[0]!).get("token")).toBe("r1");
  });
});
