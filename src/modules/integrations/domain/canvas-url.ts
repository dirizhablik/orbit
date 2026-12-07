import { DomainError } from "@/modules/shared/domain";

const FEED_PATH = /^\/feeds\/calendars\/[A-Za-z0-9_\-]+\.ics$/;
// The URL parser normalizes every IPv4 spelling (hex, octal, single number) to dotted decimal.
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

/**
 * Accepts only the shape of a Canvas calendar feed URL. Pure: DNS and
 * address checks happen when the feed is fetched.
 */
export function parseCanvasFeedUrl(input: unknown): URL {
  const url =
    typeof input === "string" && URL.canParse(input.trim()) ? new URL(input.trim()) : null;
  const ok =
    url !== null &&
    url.protocol === "https:" &&
    url.port === "" && // the parser drops the default 443
    !url.hostname.startsWith("[") &&
    !IPV4.test(url.hostname) &&
    FEED_PATH.test(url.pathname);
  if (!ok) throw new DomainError("validation_failed", "canvas_not_a_feed");
  return url;
}
