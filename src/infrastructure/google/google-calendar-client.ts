import "server-only";
import { z } from "zod";
import {
  IntegrationError,
  type GoogleCalendar,
  type GoogleCalendarClient,
} from "@/modules/integrations/application/ports";
import { GOOGLE_CALENDAR_V1_SCOPES } from "@/modules/integrations/domain";
import { TimeZoneIdSchema, type Instant } from "@/modules/shared/domain";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 15_000;
const MAX_PAGES = 100;

const TokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().optional(),
  scope: z.string().optional(),
});
const ClaimsSchema = z.object({ email: z.string() });
const CalendarListSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        summaryOverride: z.string().optional(),
        backgroundColor: z.string().optional(),
        primary: z.boolean().optional(),
        // Google marks the zone optional; it only labels timed events, whose instants carry offsets.
        timeZone: TimeZoneIdSchema.catch(TimeZoneIdSchema.parse("UTC")),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});
const EventsPageSchema = z.object({
  items: z.array(z.unknown()).default([]),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});

const fail = (code: string) => new IntegrationError(code);

/**
 * Google's error body is matched for a reason code only; it is never logged or returned,
 * and neither are URLs, since they can carry sync and page tokens.
 */
async function failureOf(res: Response, url: string): Promise<IntegrationError> {
  const body = await res.text().catch(() => "");
  const fromApi = url.startsWith(API);
  if (res.status === 410) return fail("google_sync_token_expired");
  // A token-endpoint 401 is `invalid_client`: our credentials, not the user's, so not reauth.
  if ((fromApi && res.status === 401) || (res.status === 400 && /"invalid_grant"/.test(body))) {
    return fail("google_reauth");
  }
  if (res.status === 429 || (res.status === 403 && /rateLimitExceeded|quotaExceeded/i.test(body))) {
    return fail("google_rate_limited");
  }
  // One calendar's events: deleted or unshared at Google. The calendar is gone, not the connection.
  const gone =
    res.status === 404 || (res.status === 403 && /"reason":\s*"(notFound|forbidden)"/.test(body));
  if (url.startsWith(`${API}/calendars/`) && gone) return fail("google_calendar_gone");
  return fail("google_unavailable");
}

function emailFrom(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = ClaimsSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString()));
    return claims.success ? claims.data.email : null;
  } catch {
    return null;
  }
}

/** Read-only Google Calendar over fetch. Every failure is an `IntegrationError` code. */
export class FetchGoogleCalendarClient implements GoogleCalendarClient {
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async exchangeCode(code: string, verifier: string, redirectUri: string) {
    const token = await this.token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    // Without a refresh token, or with a scope unticked on consent, sync can't work: refuse.
    if (!token.refresh_token) throw fail("google_denied");
    const granted = new Set(token.scope?.split(" "));
    if (!GOOGLE_CALENDAR_V1_SCOPES.every((s) => granted.has(s))) {
      throw fail("google_scope_missing");
    }
    return { refreshToken: token.refresh_token, email: emailFrom(token.id_token) };
  }

  async accessToken(refreshToken: string): Promise<string> {
    return (await this.token({ grant_type: "refresh_token", refresh_token: refreshToken }))
      .access_token;
  }

  async listCalendars(accessToken: string): Promise<GoogleCalendar[]> {
    const pages = await this.allPages(
      CalendarListSchema,
      (pageToken) =>
        `${API}/users/me/calendarList${pageToken ? `?${new URLSearchParams({ pageToken })}` : ""}`,
      accessToken,
    );
    return pages
      .flatMap((page) => page.items)
      .map((item) => ({
        externalId: item.id,
        name: item.summaryOverride ?? item.summary ?? item.id,
        color: item.backgroundColor ?? null,
        primary: item.primary ?? false,
        timeZone: item.timeZone,
      }));
  }

  /** Reads every page; any page failing throws, so callers never see a partial listing. */
  async listEvents(
    accessToken: string,
    calendarId: string,
    query: { syncToken: string } | { timeMin: Instant; timeMax: Instant },
  ) {
    const url = `${API}/calendars/${encodeURIComponent(calendarId)}/events`;
    const pages = await this.allPages(
      EventsPageSchema,
      (pageToken) => {
        const params = new URLSearchParams({ singleEvents: "false", maxResults: "2500", ...query });
        if (pageToken) params.set("pageToken", pageToken);
        return `${url}?${params}`;
      },
      accessToken,
    );
    const nextSyncToken = pages.at(-1)?.nextSyncToken;
    if (!nextSyncToken) throw fail("google_unavailable");
    return { items: pages.flatMap((page) => page.items), nextSyncToken };
  }

  async listInstances(
    accessToken: string,
    calendarId: string,
    eventId: string,
    window: { timeMin: Instant; timeMax: Instant },
  ) {
    const url = `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/instances`;
    const pages = await this.allPages(
      EventsPageSchema,
      (pageToken) => {
        const params = new URLSearchParams({ maxResults: "2500", ...window });
        if (pageToken) params.set("pageToken", pageToken);
        return `${url}?${params}`;
      },
      accessToken,
    );
    return pages.flatMap((page) => page.items);
  }

  async revoke(refreshToken: string): Promise<void> {
    // The token goes in the form body, never the URL.
    await this.send(z.unknown(), REVOKE_URL, {
      method: "POST",
      body: new URLSearchParams({ token: refreshToken }),
    });
  }

  private token(params: Record<string, string>) {
    return this.send(TokenSchema, TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        ...params,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
  }

  private async allPages<T extends { nextPageToken?: string | undefined }>(
    schema: z.ZodType<T>,
    urlFor: (pageToken: string | undefined) => string,
    accessToken: string,
  ): Promise<T[]> {
    const pages: T[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.get(schema, urlFor(pageToken), accessToken);
      pages.push(page);
      // A repeated page token, or paging without end, must not loop forever.
      const next = page.nextPageToken;
      if (next && (next === pageToken || pages.length >= MAX_PAGES)) {
        throw fail("google_unavailable");
      }
      pageToken = next;
    } while (pageToken);
    return pages;
  }

  private get<T>(schema: z.ZodType<T>, url: string, accessToken: string) {
    return this.send(schema, url, { headers: { authorization: `Bearer ${accessToken}` } });
  }

  private async send<T>(schema: z.ZodType<T>, url: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw fail("google_unavailable");
    }
    if (!res.ok) throw await failureOf(res, url);
    const parsed = schema.safeParse(await res.json().catch(() => undefined));
    if (!parsed.success) throw fail("google_unavailable");
    return parsed.data;
  }
}
