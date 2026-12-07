import "server-only";
import { promises as dns } from "node:dns";
import http, { type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import https from "node:https";
import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { IntegrationError, type CanvasFeedClient } from "@/modules/integrations/application/ports";
import { isPublicAddress } from "../net/public-address";
import { parseCanvasIcs } from "./ical";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;

const fail = (code: string) => new IntegrationError(code);

export interface CanvasFeedClientOptions {
  /** Resolves every address of a hostname. Defaults to `dns.promises.lookup(host, { all: true })`. */
  lookup?: (hostname: string) => Promise<LookupAddress[]>;
  /** Defaults to `https.request` (or `http.request` for an http fixture origin). */
  request?: typeof https.request;
  /** E2E only: requests to exactly `host` go to `origin`, unchecked. */
  fixture?: { host: string; origin: string } | null;
  timeoutMs?: number;
}

/**
 * Fetches a Canvas Calendar Feed, guarded against SSRF. The socket connects only to addresses
 * the guarded lookup has checked, so a name can't re-resolve to a private address in between.
 * Errors carry codes only: the feed URL is a secret and never appears in them.
 */
export class GuardedCanvasFeedClient implements CanvasFeedClient {
  private readonly resolveAll: (hostname: string) => Promise<LookupAddress[]>;
  private readonly request: typeof https.request | undefined;
  private readonly fixture: { host: string; origin: string } | null;
  private readonly timeoutMs: number;

  constructor(options: CanvasFeedClientOptions = {}) {
    this.resolveAll = options.lookup ?? ((hostname) => dns.lookup(hostname, { all: true }));
    this.request = options.request;
    this.fixture = options.fixture ?? null;
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  async fetch(url: URL, etag: string | null) {
    const fixtured = this.isFixture(url);
    if (url.username || url.password || (!fixtured && url.protocol !== "https:")) {
      throw fail("canvas_not_a_feed");
    }
    // Canvas's firewall answers 403 to a request without a User-Agent.
    const headers: OutgoingHttpHeaders = {
      accept: "text/calendar",
      "user-agent": "Orbit/0.1 (calendar feed sync)",
    };
    if (etag) headers["if-none-match"] = etag;
    const signal = AbortSignal.timeout(this.timeoutMs); // one budget across redirects

    try {
      let current = url;
      for (let redirects = 0; ; redirects++) {
        const res = await this.send(current, headers, signal);
        const status = res.statusCode ?? 0;
        if (status === 200) {
          const items = parseCanvasIcs(await readCapped(res));
          return { status: "ok" as const, etag: res.headers.etag ?? null, items };
        }
        res.destroy();
        if (status === 304) return { status: "not_modified" as const };
        if (status < 300 || status >= 400) throw fail("canvas_unreachable");

        const location = res.headers.location;
        const next = location ? URL.parse(location, current) : null;
        if (next === null || redirects >= MAX_REDIRECTS) throw fail("canvas_unreachable");
        if (
          next.host !== url.host ||
          next.protocol !== url.protocol ||
          next.username ||
          next.password
        ) {
          throw fail("canvas_blocked_address");
        }
        current = next;
      }
    } catch (error) {
      throw error instanceof IntegrationError ? error : fail("canvas_unreachable");
    }
  }

  private isFixture(url: URL): boolean {
    return this.fixture !== null && url.hostname === this.fixture.host;
  }

  private send(url: URL, headers: OutgoingHttpHeaders, signal: AbortSignal) {
    const fixture = this.isFixture(url) ? this.fixture : null;
    // Node skips `lookup` for an IP host, so the guard below would never see it.
    if (!fixture && isIP(url.hostname.replace(/^\[|\]$/g, ""))) {
      return Promise.reject(fail("canvas_blocked_address"));
    }
    const target = fixture ? new URL(`${url.pathname}${url.search}`, fixture.origin) : url;
    const request = this.request ?? (target.protocol === "http:" ? http.request : https.request);
    return new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        target,
        // A fresh agent per request: a pooled socket could predate the guarded lookup.
        { headers, signal, agent: false, ...(fixture ? {} : { lookup: this.guardedLookup }) },
        resolve,
      );
      req.on("error", reject);
      req.end();
    });
  }

  /** Node's socket lookup hook: the socket connects only to addresses that passed the check. */
  private readonly guardedLookup: LookupFunction = (hostname, options, callback) => {
    this.publicAddresses(hostname).then(
      ([first, ...rest]) =>
        options.all
          ? callback(null, [first, ...rest])
          : callback(null, first.address, first.family),
      (error: IntegrationError) => callback(error, ""),
    );
  };

  /** Every address of `hostname`, refused if any is private. */
  private async publicAddresses(hostname: string): Promise<[LookupAddress, ...LookupAddress[]]> {
    const addresses = await this.resolveAll(hostname).catch(() => {
      throw fail("canvas_unreachable");
    });
    const [first, ...rest] = addresses;
    if (first === undefined) throw fail("canvas_unreachable");
    if (!addresses.every((a) => isPublicAddress(a.address))) throw fail("canvas_blocked_address");
    return [first, ...rest];
  }
}

async function readCapped(res: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      res.destroy();
      throw fail("canvas_unreachable");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
