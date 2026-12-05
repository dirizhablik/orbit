import { describe, expect, it } from "vitest";
import { isPublicAddress } from "@/infrastructure/net/public-address";

describe("isPublicAddress", () => {
  it.each([
    "0.0.0.0",
    "0.255.1.2",
    "10.0.0.5",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "169.254.169.254", // cloud metadata
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "198.19.255.255",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "febf::1",
    "ff02::1",
    "::ffff:10.0.0.5",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a00:5", // 10.0.0.5, hex spelling
    "64:ff9b::a00:5", // NAT64
    "64:ff9b::808:808",
    "2002:a00:5::1", // 6to4
    "2002:808:808::1",
    "::10.0.0.5", // IPv4-compatible
    "::808:808",
    "fec0::1", // site-local
    "feff::1",
    "not-an-ip",
    "",
  ])("%s is not public", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["8.8.8.8", "2606:4700::1111", "100.63.255.255", "172.32.0.1", "::ffff:8.8.8.8"])(
    "%s is public",
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );
});
