import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };
/** server-only throws outside Next; tests of server code import it as an empty module. */
const serverAlias = {
  ...alias,
  "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
};

export default defineConfig({
  resolve: { alias },
  test: {
    globals: false,
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/infrastructure/db/database.types.ts",
        "src/components/ui/**",
        "src/app/**/layout.tsx",
        "**/index.ts",
      ],
      reporter: ["text-summary", "html", "lcov"],
      // Enforced for pure logic, where coverage is cheap and meaningful.
      thresholds: {
        "src/modules/**/domain/**": { lines: 90, branches: 85, functions: 90 },
        "src/infrastructure/{config,logging}/{env-schema,logger,redact}.ts": {
          lines: 90,
          branches: 85,
          functions: 90,
        },
      },
    },
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          globals: false,
          environment: "node",
          include: ["tests/unit/**/*.test.ts"],
        },
      },
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "component",
          globals: false,
          environment: "jsdom",
          include: ["tests/component/**/*.test.tsx"],
          setupFiles: ["tests/component/setup.ts"],
        },
      },
      {
        // The account deleter test needs the real admin client.
        resolve: { alias: serverAlias },
        test: {
          name: "integration",
          globals: false,
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["tests/integration/global-setup.ts"],
          fileParallelism: false,
          testTimeout: 20000,
        },
      },
      {
        // A manual check against the real AI (`pnpm test:quality`); never in test, check or CI.
        resolve: { alias: serverAlias },
        test: {
          name: "quality",
          globals: false,
          environment: "node",
          include: ["tests/quality/**/*.test.ts"],
          fileParallelism: false,
        },
      },
    ],
  },
});
