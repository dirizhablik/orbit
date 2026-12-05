import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::", 96], // IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["2002::", 16], // 6to4
  ["fec0::", 10], // site-local
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/**
 * False for private, loopback, link-local (incl. cloud metadata), shared, benchmark, multicast
 * and reserved ranges, and for anything that isn't an IP. BlockList matches IPv4 rules against
 * IPv4-mapped IPv6 (`::ffff:10.0.0.5`) too.
 */
export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 0) return false;
  return !blocked.check(ip, version === 4 ? "ipv4" : "ipv6");
}
