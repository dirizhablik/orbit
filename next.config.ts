import type { NextConfig } from "next";
import { assertNoPublicSecrets } from "./src/infrastructure/config/env-schema";

// Fail the build, not just a request, if a secret would be inlined into client bundles.
assertNoPublicSecrets(process.env);

// The Content Security Policy is per-request (nonce): see src/proxy.ts.
const isDev = process.env.NODE_ENV === "development";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000" }]),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  reactStrictMode: true,
  typedRoutes: true,
  // The local embedder's ONNX runtime is loaded through createRequire, which tracing misses. Ship
  // only the build machine's binary (all platforms would be ~300 MB). docs/decisions/2026-12-embedder.md
  // Only where events are guessed: the signed-in app (its server actions create, edit, answer and
  // sync on open) and the daily sync. Keys are Turbopack route paths, route groups included.
  outputFileTracingIncludes: Object.fromEntries(
    ["/(app)/**", "/api/cron/sync"].map((route) => [
      route,
      [
        `./node_modules/.pnpm/@huggingface+transformers@*/node_modules/onnxruntime-node/{package.json,dist/*.js,bin/napi-v6/${process.platform}/${process.arch}/*}`,
        "./node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-common/{package.json,dist/cjs/**}",
      ],
    ]),
  ),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [{ source: "/settings", destination: "/settings/account", permanent: false }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
