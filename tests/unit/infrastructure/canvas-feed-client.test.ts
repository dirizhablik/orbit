import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { LookupAddress } from "node:dns";
import {
  createServer,
  type ClientRequest,
  type IncomingMessage,
  type RequestOptions,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GuardedCanvasFeedClient } from "@/infrastructure/canvas/canvas-feed-client";
import { parseCanvasIcs } from "@/infrastructure/canvas/ical";
import { IntegrationError } from "@/modules/integrations/application/ports";

const FEED = readFileSync(new URL("../../fixtures/canvas/feed.ics", import.meta.url), "utf8");
const FEED_URL = new URL("https://school.instructure.com/feeds/calendars/user_abc123.ics");

type Reply =
  { status: number; headers?: Record<string, string>; body?: string | Iterable<Buffer> } | "hang";
type Call = { url: URL; options: RequestOptions; connectedTo?: unknown };

/**
 * Stands in for `https.request`. Like Node's socket, it calls `options.lookup` (when given)
 * before "connecting", and records the addresses the lookup handed over.
 */
function fakeRequest(...replies: Reply[]) {
  const calls: Call[] = [];
  const request = (
    url: URL,
    options: RequestOptions,
    onResponse: (res: IncomingMessage) => void,
  ) => {
    const req = new EventEmitter() as ClientRequest;
    const call: Call = { url, options };
    calls.push(call);
    options.signal?.addEventListener("abort", () => req.emit("error", options.signal?.reason));
    const respond = () => {
      const reply = replies.shift();
      if (reply === undefined) throw new Error("unexpected request");
      if (reply === "hang") return;
      const body = reply.body ?? "";
      const res = Readable.from(typeof body === "string" ? [Buffer.from(body)] : body);
      Object.assign(res, { statusCode: reply.status, headers: reply.headers ?? {} });
      onResponse(res as unknown as IncomingMessage);
    };
    req.end = (() => {
      const lookup = options.lookup;
      if (!lookup) respond();
      else
        lookup(url.hostname, { all: true }, (error, addresses) => {
          if (error) return void req.emit("error", error);
          call.connectedTo = addresses;
          respond();
        });
      return req;
    }) as ClientRequest["end"];
    return req;
  };
  return { request: request as never, calls };
}

const resolvesTo =
  (...addresses: string[]) =>
  async (): Promise<LookupAddress[]> =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const ok = (body = FEED, headers: Record<string, string> = {}) => ({
  status: 200,
  headers: { "content-type": "text/calendar; charset=utf-8", ...headers },
  body,
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(IntegrationError);
  return (error as IntegrationError).code;
}

describe("GuardedCanvasFeedClient", () => {
  it("blocks a hostname resolving to 10.0.0.5", async () => {
    const { request, calls } = fakeRequest(ok());
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("10.0.0.5"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
    expect(calls[0]?.connectedTo).toBeUndefined();
  });

  it("blocks through Node's real https.request, before any connection", async () => {
    const lookup = vi.fn(resolvesTo("169.254.169.254"));
    const client = new GuardedCanvasFeedClient({ lookup });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
    expect(lookup).toHaveBeenCalledWith("school.instructure.com");
  });

  it.each([
    "https://169.254.169.254/feeds/calendars/x.ics",
    "https://[::1]/feeds/calendars/x.ics",
    "https://[::ffff:127.0.0.1]/feeds/calendars/x.ics",
  ])("blocks the IP-literal host of %s, which Node never looks up", async (href) => {
    const lookup = vi.fn(resolvesTo("8.8.8.8"));
    const client = new GuardedCanvasFeedClient({ lookup });
    expect(await codeOf(client.fetch(new URL(href), null))).toBe("canvas_blocked_address");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("blocks when any of several addresses is private", async () => {
    const { request } = fakeRequest(ok());
    const client = new GuardedCanvasFeedClient({
      lookup: resolvesTo("8.8.8.8", "::ffff:127.0.0.1"),
      request,
    });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
  });

  it("connects to the addresses it validated", async () => {
    const { request, calls } = fakeRequest(ok());
    const lookup = vi.fn(resolvesTo("8.8.8.8", "2606:4700::1111"));
    const client = new GuardedCanvasFeedClient({ lookup, request });
    await client.fetch(FEED_URL, null);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(calls[0]?.connectedTo).toEqual([
      { address: "8.8.8.8", family: 4 },
      { address: "2606:4700::1111", family: 6 },
    ]);
  });

  it("maps a DNS failure to canvas_unreachable", async () => {
    const { request } = fakeRequest(ok());
    const lookup = async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" }));
    const client = new GuardedCanvasFeedClient({ lookup, request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_unreachable");
  });

  it("rejects URLs carrying credentials before any lookup", async () => {
    const lookup = vi.fn(resolvesTo("8.8.8.8"));
    const client = new GuardedCanvasFeedClient({ lookup, request: fakeRequest().request });
    const url = new URL(FEED_URL);
    url.username = "admin";
    expect(await codeOf(client.fetch(url, null))).toBe("canvas_not_a_feed");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("blocks a redirect to another host", async () => {
    const { request, calls } = fakeRequest({
      status: 302,
      headers: { location: "https://internal.example/feeds/calendars/x.ics" },
    });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
    expect(calls).toHaveLength(1);
  });

  it("blocks a redirect that downgrades to http", async () => {
    const { request } = fakeRequest({
      status: 301,
      headers: { location: "http://school.instructure.com/feeds/calendars/user_abc123.ics" },
    });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
  });

  it("follows a same-host redirect, re-validating the address", async () => {
    const { request, calls } = fakeRequest(
      { status: 302, headers: { location: "/feeds/calendars/user_moved.ics" } },
      ok(),
    );
    const lookup = vi.fn(resolvesTo("8.8.8.8"));
    const client = new GuardedCanvasFeedClient({ lookup, request });
    const result = await client.fetch(FEED_URL, null);
    expect(result.status).toBe("ok");
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/feeds/calendars/user_abc123.ics",
      "/feeds/calendars/user_moved.ics",
    ]);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("blocks a same-host redirect when the name now resolves privately", async () => {
    const { request } = fakeRequest({
      status: 302,
      headers: { location: "/feeds/calendars/b.ics" },
    });
    const lookup = vi
      .fn<() => Promise<LookupAddress[]>>()
      .mockImplementationOnce(resolvesTo("8.8.8.8"))
      .mockImplementationOnce(resolvesTo("10.0.0.5"));
    const client = new GuardedCanvasFeedClient({ lookup, request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
  });

  it("gives up after 3 redirects", async () => {
    const hop = { status: 302, headers: { location: "/feeds/calendars/loop.ics" } };
    const { request, calls } = fakeRequest(hop, hop, hop, hop);
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_unreachable");
    expect(calls).toHaveLength(4);
  });

  it("returns not_modified on 304 with If-None-Match sent", async () => {
    const { request, calls } = fakeRequest({ status: 304 });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await client.fetch(FEED_URL, '"v1"')).toEqual({ status: "not_modified" });
    expect(calls[0]?.options.headers).toMatchObject({ "if-none-match": '"v1"' });
  });

  it("sends a User-Agent: Canvas's firewall answers 403 without one", async () => {
    const { request, calls } = fakeRequest(ok());
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    await client.fetch(FEED_URL, null);
    expect(calls[0]?.options.headers).toMatchObject({ "user-agent": expect.any(String) });
  });

  it("sends no If-None-Match without an etag, and returns the new etag", async () => {
    const { request, calls } = fakeRequest(ok(FEED, { etag: '"v2"' }));
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    const result = await client.fetch(FEED_URL, null);
    expect(result).toMatchObject({ status: "ok", etag: '"v2"' });
    expect(calls[0]?.options.headers).not.toHaveProperty("if-none-match");
  });

  it("stops at 5 MB", async () => {
    const chunk = Buffer.alloc(1024 * 1024, "a");
    const { request } = fakeRequest({ status: 200, body: Array.from({ length: 6 }, () => chunk) });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_unreachable");
  });

  it("maps a timeout to canvas_unreachable", async () => {
    const { request, calls } = fakeRequest("hang");
    const client = new GuardedCanvasFeedClient({
      lookup: resolvesTo("8.8.8.8"),
      request,
      timeoutMs: 20,
    });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_unreachable");
    expect(calls[0]?.options.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps an error status to canvas_unreachable", async () => {
    const { request } = fakeRequest({ status: 404, body: "gone" });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_unreachable");
  });

  it("rejects a body that is not a calendar", async () => {
    const { request } = fakeRequest({
      status: 200,
      headers: { "content-type": "text/html" },
      body: "<html><body>Log in</body></html>",
    });
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_not_a_feed");
  });

  it("parses the fixture feed into items", async () => {
    const { request } = fakeRequest(ok());
    const client = new GuardedCanvasFeedClient({ lookup: resolvesTo("8.8.8.8"), request });
    const result = await client.fetch(FEED_URL, null);
    expect(result.status === "ok" && result.items.map((i) => i.uid)).toEqual([
      "event-assignment-90001",
      "event-assignment-90002",
      "event-calendar-event-70001",
    ]);
  });

  describe("E2E fixture", () => {
    const fixture = { host: "canvas.test", origin: "http://127.0.0.1:4010" };
    const fixtureUrl = new URL("https://canvas.test/feeds/calendars/user_e2e.ics");

    it("reroutes the fixture host to the fixture origin without DNS checks", async () => {
      const { request, calls } = fakeRequest(ok());
      const lookup = vi.fn(resolvesTo("10.0.0.5"));
      const client = new GuardedCanvasFeedClient({ lookup, request, fixture });
      expect((await client.fetch(fixtureUrl, null)).status).toBe("ok");
      expect(calls[0]?.url.href).toBe("http://127.0.0.1:4010/feeds/calendars/user_e2e.ics");
      expect(calls[0]?.options.lookup).toBeUndefined();
      expect(lookup).not.toHaveBeenCalled();
    });

    it("fetches the fixture through Node's real http client (loopback only)", async () => {
      const server = createServer((req, res) => {
        if (req.headers["if-none-match"] === '"v1"') return void res.writeHead(304).end();
        res.writeHead(200, { "content-type": "text/calendar", etag: '"v1"' }).end(FEED);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const client = new GuardedCanvasFeedClient({
          fixture: { host: "canvas.test", origin: `http://127.0.0.1:${port}` },
        });
        const first = await client.fetch(fixtureUrl, null);
        expect(first).toMatchObject({ status: "ok", etag: '"v1"' });
        expect(first.status === "ok" && first.items).toHaveLength(3);
        expect(await client.fetch(fixtureUrl, '"v1"')).toEqual({ status: "not_modified" });
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    it("guards every other host as usual", async () => {
      const { request } = fakeRequest(ok());
      const client = new GuardedCanvasFeedClient({
        lookup: resolvesTo("127.0.0.1"),
        request,
        fixture,
      });
      expect(await codeOf(client.fetch(FEED_URL, null))).toBe("canvas_blocked_address");
    });

    it("without a fixture, canvas.test is resolved and guarded", async () => {
      const { request, calls } = fakeRequest(ok());
      const lookup = vi.fn(resolvesTo("127.0.0.1"));
      const client = new GuardedCanvasFeedClient({ lookup, request, fixture: null });
      expect(await codeOf(client.fetch(fixtureUrl, null))).toBe("canvas_blocked_address");
      expect(lookup).toHaveBeenCalledWith("canvas.test");
      expect(calls[0]?.url.host).toBe("canvas.test");
    });
  });
});

const vcal = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
const vevent = (uid: string, ...lines: string[]) => [
  "BEGIN:VEVENT",
  `UID:${uid}`,
  "SUMMARY:Item",
  ...lines,
  "END:VEVENT",
];
const NEW_YORK_VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  "TZID:America/New_York",
  "BEGIN:STANDARD",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "END:STANDARD",
  "BEGIN:DAYLIGHT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "END:DAYLIGHT",
  "END:VTIMEZONE",
];

describe("parseCanvasIcs", () => {
  it("maps the fixture feed's fields and times", () => {
    expect(parseCanvasIcs(FEED)).toEqual([
      {
        uid: "event-assignment-90001",
        summary: "Problem Set 7 [MATH-221-01]",
        description: "Submit as a single PDF.",
        url: "https://canvas.test/courses/101/assignments/90001",
        start: { at: "2026-11-07T05:59:00.000Z", timeZone: "UTC" },
        end: { at: "2026-11-07T05:59:00.000Z", timeZone: "UTC" },
      },
      {
        uid: "event-assignment-90002",
        summary: "Reading response [HIST-105-02]",
        description: null,
        url: "https://canvas.test/courses/102/assignments/90002",
        start: { date: "2026-11-10" },
        end: { date: "2026-11-11" },
      },
      {
        uid: "event-calendar-event-70001",
        summary: "Midterm review session [CHEM-110-01]",
        description: null,
        url: "https://canvas.test/calendar?event_id=70001",
        start: { at: "2026-11-04T15:00:00.000Z", timeZone: "UTC" },
        end: { at: "2026-11-04T16:15:00.000Z", timeZone: "UTC" },
      },
    ]);
  });

  it("ignores the feed's VTIMEZONE rules: tzdb decides", () => {
    const lying = NEW_YORK_VTIMEZONE.map((line) =>
      line.replace(/TZOFFSET(FROM|TO):-0[45]00/, "TZOFFSET$1:+0900"),
    );
    const items = parseCanvasIcs(
      vcal(
        ...lying,
        ...vevent("summer", "DTSTART;TZID=America/New_York:20260710T090000"),
        ...vevent("winter", "DTSTART;TZID=America/New_York:20261210T090000"),
        ...vevent("fall-back-overlap", "DTSTART;TZID=America/New_York:20261101T013000"),
      ),
    );
    expect(items.map((i) => i.start)).toEqual([
      { at: "2026-07-10T13:00:00.000Z", timeZone: "America/New_York" },
      { at: "2026-12-10T14:00:00.000Z", timeZone: "America/New_York" },
      { at: "2026-11-01T05:30:00.000Z", timeZone: "America/New_York" },
    ]);
  });

  it("doesn't expand a hostile VTIMEZONE (MINUTELY rule since 1970)", () => {
    const started = performance.now();
    const items = parseCanvasIcs(
      vcal(
        "BEGIN:VTIMEZONE",
        "TZID:X/Y",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "RRULE:FREQ=MINUTELY",
        "TZOFFSETFROM:+0000",
        "TZOFFSETTO:+0100",
        "END:STANDARD",
        "END:VTIMEZONE",
        ...vevent("e", "DTSTART;TZID=X/Y:20260101T090000", "DTEND;TZID=X/Y:20260101T100000"),
      ),
    );
    expect(performance.now() - started).toBeLessThan(1000);
    expect(items[0]).toMatchObject({
      start: { at: "2026-01-01T09:00:00.000Z", timeZone: "UTC" },
      end: { at: "2026-01-01T10:00:00.000Z", timeZone: "UTC" },
    });
  });

  it("resolves an IANA TZID with no VTIMEZONE, independent of the machine zone", () => {
    const items = parseCanvasIcs(
      vcal(
        ...vevent("paris-summer", "DTSTART;TZID=Europe/Paris:20260710T090000"),
        ...vevent("paris-winter", "DTSTART;TZID=Europe/Paris:20261231T233000"),
        ...vevent("ny-fall-back-day", "DTSTART;TZID=America/New_York:20261101T030000"),
        ...vevent("ny-spring-forward-day", "DTSTART;TZID=America/New_York:20260308T030000"),
        // RFC 5545: a repeated time is its first occurrence; a skipped one uses the offset before the gap.
        ...vevent("ny-fall-back-overlap", "DTSTART;TZID=America/New_York:20261101T013000"),
        ...vevent("ny-spring-forward-gap", "DTSTART;TZID=America/New_York:20260308T023000"),
        ...vevent("alias-zone", "DTSTART;TZID=US/Eastern:20260710T090000"),
      ),
    );
    expect(items.map((i) => i.start)).toEqual([
      { at: "2026-07-10T07:00:00.000Z", timeZone: "Europe/Paris" },
      { at: "2026-12-31T22:30:00.000Z", timeZone: "Europe/Paris" },
      { at: "2026-11-01T08:00:00.000Z", timeZone: "America/New_York" },
      { at: "2026-03-08T07:00:00.000Z", timeZone: "America/New_York" },
      { at: "2026-11-01T05:30:00.000Z", timeZone: "America/New_York" },
      { at: "2026-03-08T07:30:00.000Z", timeZone: "America/New_York" },
      { at: "2026-07-10T13:00:00.000Z", timeZone: "America/New_York" },
    ]);
  });

  it("reads floating times and unknown TZIDs as UTC", () => {
    const items = parseCanvasIcs(
      vcal(
        ...vevent("floating", "DTSTART:20261104T150000"),
        ...vevent("unknown-zone", "DTSTART;TZID=Campus Time:20261104T150000"),
      ),
    );
    expect(items.map((i) => i.start)).toEqual([
      { at: "2026-11-04T15:00:00.000Z", timeZone: "UTC" },
      { at: "2026-11-04T15:00:00.000Z", timeZone: "UTC" },
    ]);
  });

  it("keeps date-only items as dates, across the end of the year", () => {
    const [item] = parseCanvasIcs(
      vcal(...vevent("nye", "DTSTART;VALUE=DATE:20261231", "DTEND;VALUE=DATE:20270101")),
    );
    expect(item).toMatchObject({ start: { date: "2026-12-31" }, end: { date: "2027-01-01" } });
  });

  it("reads VEVENTs only, and skips events without a UID or start", () => {
    const items = parseCanvasIcs(
      vcal(
        "BEGIN:VTODO",
        "UID:todo-1",
        "DTSTART:20261104T150000Z",
        "END:VTODO",
        ...vevent("kept", "DTSTART:20261104T150000Z"),
        ...vevent("no-start"),
        "BEGIN:VEVENT",
        "DTSTART:20261104T150000Z",
        "END:VEVENT",
      ),
    );
    expect(items.map((i) => i.uid)).toEqual(["kept"]);
    expect(items[0]?.end).toBeNull();
  });

  it.each([
    ["HTML", "<html><body>Sign in</body></html>"],
    ["empty text", ""],
    ["another component", "BEGIN:VCARD\r\nVERSION:4.0\r\nEND:VCARD"],
  ])("throws canvas_not_a_feed on %s", (_label, text) => {
    expect(() => parseCanvasIcs(text)).toThrow(IntegrationError);
    expect(() => parseCanvasIcs(text)).toThrow("canvas_not_a_feed");
  });
});
